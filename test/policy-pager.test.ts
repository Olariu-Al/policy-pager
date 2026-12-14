import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createClient } from "@1claw/sdk";
import { AGENT, VAULT, fakeApi } from "./fake.ts";
import { ALLOWED, list, remove, subscribe, test as pagerTest, type Ctx } from "../src/policy-pager.ts";

const ctx = (file: string) => {
  const lines: string[] = [];
  const c: Ctx = { c: createClient({ baseUrl: "http://mock.local", apiKey: "test-human-key" }), log: (s) => lines.push(s), envFile: file, waitMs: 0 };
  return { c, out: () => lines.join("\n") };
};
const envFile = (await import("./fake.ts")).envFile;

test("subscribe: random topic goes to .env, never printed whole; default events", async () => {
  delete process.env.PAGER_NTFY_TOPIC;
  const api = fakeApi();
  const file = envFile();
  const { c, out } = ctx(file);
  assert.equal(await subscribe(c), 0);
  const topic = /^PAGER_NTFY_TOPIC=(pp-[0-9a-f]{16})$/m.exec(readFileSync(file, "utf8"))?.[1];
  assert.ok(topic);
  assert.deepEqual(api.hooks.map((h) => [h.url, h.events]), ["policy.created", "policy.deleted", "approval.created"].map((e) => [`https://ntfy.sh/${topic}?title=${e}`, [e]]));
  assert.ok(!out().includes(topic) && !out().includes("whsec"));
  assert.match(out(), /webhook 33333330-.*policy\.created/);
});

test("subscribe: refuses events outside the allowlist, before any API call", async () => {
  const api = fakeApi();
  await assert.rejects(subscribe(ctx(envFile()).c, undefined, "policy.created,secret.read"), /not allowed: secret\.read/);
  assert.ok(ALLOWED.includes("policy.created"));
  assert.equal(api.hooks.length, 0);
});

test("subscribe: rejects a weak topic and a topic that differs from .env", async () => {
  fakeApi();
  process.env.PAGER_NTFY_TOPIC = "";
  delete process.env.PAGER_NTFY_TOPIC;
  await assert.rejects(subscribe(ctx(envFile()).c, "abc"), /topic must match/);
  process.env.PAGER_NTFY_TOPIC = "pp-saved-topic1";
  await assert.rejects(subscribe(ctx(envFile()).c, "pp-other-topic1"), /already set/);
});

test("list masks the topic; remove validates the id and deletes", async () => {
  const api = fakeApi();
  process.env.PAGER_NTFY_TOPIC = "pp-saved-topic1";
  const { c, out } = ctx(envFile());
  await subscribe(c);
  await list(c);
  assert.doesNotMatch(out(), /pp-saved-topic1/);
  assert.match(out(), /3 webhook\(s\)[\s\S]*https:\/\/ntfy\.sh\/pp-sa…\?title=policy\.created/);
  await assert.rejects(remove(c, "nope"), /usage/);
  assert.equal(await remove(c, api.hooks[0].id), 0);
  assert.equal(api.hooks.length, 2);
  assert.equal(await remove(c, "all"), 0);
  assert.equal(api.hooks.length, 0);
});

test("test: creates and deletes the policy, then reports both deliveries", async () => {
  const api = fakeApi();
  process.env.PAGER_NTFY_TOPIC = "pp-saved-topic1";
  const { c, out } = ctx(envFile());
  await subscribe(c);
  assert.equal(await pagerTest(c, VAULT, AGENT), 0);
  assert.equal(api.policies.size, 0);
  assert.match(out(), /ntfy \d\d:\d\d:\d\dZ  policy\.created[\s\S]*policy\.deleted[\s\S]*ok:/);
  assert.deepEqual(api.bodies.filter((b: any) => b.secret_path_pattern).map((b: any) => [b.secret_path_pattern, b.permissions]), [["policy-pager-test/**", ["read"]]]);
});

test("test: exit 1 when ntfy never gets the pages; policy is still deleted", async () => {
  const api = fakeApi({ ntfyDelivers: false });
  process.env.PAGER_NTFY_TOPIC = "pp-saved-topic1";
  const { c, out } = ctx(envFile());
  await subscribe(c);
  assert.equal(await pagerTest(c, VAULT, AGENT), 1);
  assert.equal(api.policies.size, 0);
  assert.match(out(), /FAIL/);
});

test("test: needs a subscription first; a 402 stops with a clear message", async () => {
  fakeApi();
  process.env.PAGER_NTFY_TOPIC = "pp-saved-topic1";
  await assert.rejects(pagerTest(ctx(envFile()).c, VAULT, AGENT), /subscribe/);
  fakeApi({ status: 402 });
  await assert.rejects(list(ctx(envFile()).c), /402 quota or payment required/);
});
