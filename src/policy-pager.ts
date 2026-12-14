#!/usr/bin/env node
// policy-pager: page a phone (ntfy.sh) when a 1Claw access policy or approval changes.
//   policy-pager subscribe [--topic t] [--events a,b]   create the org webhook (topic is random, stored in .env)
//   policy-pager list | remove <id|all>                   webhooks of the org (topic masked)
//   policy-pager test                                   create + delete a throwaway read-only policy, show what ntfy received
import { createClient } from "@1claw/sdk";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

type Client = ReturnType<typeof createClient>;
type Envelope<T> = { data: T | null; error: { message: string; detail?: string } | null; meta?: { status: number } };
export type Ctx = { c: Client; log: (s: string) => void; envFile: string; waitMs: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOPIC = /^[A-Za-z0-9_-]{8,64}$/;
const NTFY = "https://ntfy.sh";
export const ALLOWED = ["policy.created", "policy.deleted", "approval.created", "approval.decided"];
const DEFAULT_EVENTS = ["policy.created", "policy.deleted", "approval.created"];
const TEST_PATH = "policy-pager-test/**";

/** Unwrap an SDK envelope. A 402 is quota or payment: stop, never retry. */
function must<T>(res: Envelope<T>, what: string): T {
  if (!res.error) return res.data as T;
  const status = res.meta?.status ?? 0;
  if (status === 402) throw new Error(`${what}: 402 quota or payment required. Stopping (not retrying). Check \`1claw billing usage\`.`);
  throw new Error(`${what}: HTTP ${status} ${res.error.detail ?? res.error.message}`);
}

// The topic is the only thing protecting the feed: never print it whole.
const mask = (t: string) => t.slice(0, 5) + "…";
const maskUrl = (u: string) => u.replace(/^(https:\/\/ntfy\.sh\/)([^?]+)/, (_, a, t) => a + mask(t));
// The webhook body carries no event name (only vault_id and policy_id), so one webhook per event sets the ntfy title.
const hookUrl = (topic: string, event: string) => `${NTFY}/${topic}?title=${event}`;

export async function subscribe(ctx: Ctx, topicArg?: string, eventsArg?: string): Promise<number> {
  const events = eventsArg ? eventsArg.split(",") : DEFAULT_EVENTS;
  const bad = events.filter((e) => !ALLOWED.includes(e));
  if (bad.length) throw new Error(`event not allowed: ${bad.join(", ")} (allowed: ${ALLOWED.join(", ")})`);
  const saved = process.env.PAGER_NTFY_TOPIC;
  const topic = topicArg ?? saved ?? "pp-" + randomBytes(8).toString("hex");
  if (!TOPIC.test(topic)) throw new Error(`topic must match ${TOPIC}`);
  if (saved && saved !== topic) throw new Error("PAGER_NTFY_TOPIC is already set in .env and differs from --topic: edit .env first");
  const ids: string[] = [];
  for (const e of events) ids.push(must(await ctx.c.webhooks.create({ url: hookUrl(topic, e), events: [e] }), `create webhook ${e}`).id);
  if (!saved) {
    appendFileSync(ctx.envFile, `PAGER_NTFY_TOPIC=${topic}\n`);
    process.env.PAGER_NTFY_TOPIC = topic;
  }
  ctx.log(`ntfy topic ${mask(topic)} (kept in .env, subscribe to it in the ntfy app)`);
  events.forEach((e, i) => ctx.log(`webhook ${ids[i]}  ${e}`));
  return 0;
}

export async function list(ctx: Ctx): Promise<number> {
  const { webhooks } = must(await ctx.c.webhooks.list(), "list webhooks");
  ctx.log(`${webhooks.length} webhook(s)`);
  for (const w of webhooks) ctx.log(`  ${w.id}  ${w.is_active ? "active  " : "inactive"} ${maskUrl(w.url)}`);
  return 0;
}

export async function remove(ctx: Ctx, id?: string): Promise<number> {
  const topic = process.env.PAGER_NTFY_TOPIC ?? "";
  if (id === "all") { // every webhook that points at this topic
    const { webhooks } = must(await ctx.c.webhooks.list(), "list webhooks");
    for (const w of webhooks.filter((w) => topic && w.url.startsWith(`${NTFY}/${topic}?`))) await remove(ctx, w.id);
    return 0;
  }
  if (!id || !UUID.test(id)) throw new Error("usage: policy-pager remove <webhook-id | all>");
  must(await ctx.c.webhooks.delete(id), "delete webhook");
  ctx.log(`removed ${id}`);
  return 0;
}

/** Read the topic's recent messages and keep the ones whose payload names `policyId`. */
async function received(topic: string, policyId: string) {
  const res = await fetch(`${NTFY}/${topic}/json?poll=1&since=2m`);
  if (!res.ok) throw new Error(`ntfy: HTTP ${res.status}`);
  const out = new Map<string, { time: number; event: string }>();
  for (const line of (await res.text()).split("\n").filter(Boolean)) {
    try {
      const m = JSON.parse(line);
      const body = JSON.parse(m.message);
      // 1Claw retries or double-delivers: one row per (event, policy).
      if (m.event === "message" && body.policy_id === policyId) out.set(m.title + policyId, { time: m.time, event: String(m.title) });
    } catch { /* not ours: another message on the topic */ }
  }
  return [...out.values()].sort((a, b) => a.time - b.time);
}

export async function test(ctx: Ctx, vault: string, agent: string): Promise<number> {
  const topic = process.env.PAGER_NTFY_TOPIC ?? "";
  if (!TOPIC.test(topic)) throw new Error("no PAGER_NTFY_TOPIC in .env: run `policy-pager subscribe` first");
  const { webhooks } = must(await ctx.c.webhooks.list(), "list webhooks");
  const live = (e: string) => webhooks.some((w) => w.is_active && w.url === hookUrl(topic, e) && w.events.includes(e));
  if (!live("policy.created") || !live("policy.deleted")) throw new Error("no active policy.created + policy.deleted webhooks for this topic: run `policy-pager subscribe` first");
  const p = must(await ctx.c.access.grantAgent(vault, agent, ["read"], { secretPathPattern: TEST_PATH }), "create test policy");
  ctx.log(`created read-only policy on ${TEST_PATH}, deleting it now`);
  try { must(await ctx.c.access.revoke(vault, p.id), "delete test policy"); } catch (e) {
    ctx.log(`WARNING: test policy ${p.id} was not deleted, remove it by hand`);
    throw e;
  }
  let got: Awaited<ReturnType<typeof received>> = [];
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, ctx.waitMs));
    got = await received(topic, p.id);
    if (got.some((g) => g.event === "policy.created") && got.some((g) => g.event === "policy.deleted")) break;
  }
  for (const g of got) ctx.log(`  ntfy ${new Date(g.time * 1000).toISOString().slice(11, 19)}Z  ${g.event}`);
  const ok = got.length >= 2;
  ctx.log(ok ? "ok: both changes reached the topic" : "FAIL: the pages did not arrive");
  return ok ? 0 : 1;
}

export async function main(argv: string[], log: (s: string) => void = console.log, waitMs = 4000): Promise<number> {
  const args = [...argv];
  const flag = (f: string) => {
    const i = args.indexOf(f);
    return i < 0 ? undefined : args.splice(i, 2)[1];
  };
  const topic = flag("--topic");
  const events = flag("--events");
  const [command, arg] = args;
  if (!["subscribe", "list", "remove", "test"].includes(command)) {
    log("usage: policy-pager <subscribe [--topic t] [--events a,b] | list | remove <id|all> | test>");
    return 2;
  }
  const key = process.env.ONECLAW_API_KEY;
  if (!key) throw new Error("missing ONECLAW_API_KEY, a human 1ck_ key: webhooks are human-only (see .env.example)");
  const ctx: Ctx = {
    c: createClient({ baseUrl: process.env.ONECLAW_BASE_URL ?? "https://api.1claw.co", apiKey: key }),
    log,
    envFile: fileURLToPath(new URL("../.env", import.meta.url)),
    waitMs,
  };
  switch (command) {
    case "subscribe": return subscribe(ctx, topic, events);
    case "list": return list(ctx);
    case "remove": return remove(ctx, arg);
    default: {
      const vault = process.env.ONECLAW_VAULT_ID ?? "";
      const agent = process.env.PAGER_TEST_AGENT_ID ?? "";
      if (!UUID.test(vault) || !UUID.test(agent)) throw new Error("ONECLAW_VAULT_ID and PAGER_TEST_AGENT_ID must be UUIDs (see .env.example)");
      return test(ctx, vault, agent);
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  // Credentials come from the environment, or from the .env next to this install (so it works from any folder).
  const own = fileURLToPath(new URL("../.env", import.meta.url));
  if (!process.env.ONECLAW_API_KEY && existsSync(own)) process.loadEnvFile(own);
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: Error) => {
      console.error(`policy-pager: ${err.message}`);
      process.exit(2);
    },
  );
}
