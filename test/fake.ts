// In-memory fake of the 1Claw webhooks + policies API and of ntfy.sh. Never touches the network.
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

export const VAULT = "11111111-1111-4111-8111-111111111111";
export const AGENT = "22222222-2222-4222-8222-222222222222";
type Hook = { id: string; url: string; events: string[]; is_active: boolean; created_at: string };

export function fakeApi(opts: { status?: number; ntfyDelivers?: boolean } = {}) {
  const hooks: Hook[] = [];
  const calls: string[] = [];
  const bodies: unknown[] = [];
  const ntfy: string[] = []; // ndjson lines, as ntfy.sh serves them
  const policies = new Set<string>();
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  // Like the real thing: the body has no event name, the webhook URL's ?title= becomes the ntfy title. Delivered twice, as seen live.
  const push = (event: string, policy_id: string) => {
    for (const hit of hooks.filter((h) => h.events.includes(event)))
      for (let i = 0; i < 2 && opts.ntfyDelivers !== false; i++)
        ntfy.push(JSON.stringify({ id: `n${ntfy.length}`, time: 1_765_000_000 + ntfy.length, event: "message", title: new URL(hit.url).searchParams.get("title"), message: JSON.stringify({ vault_id: VAULT, policy_id }) }));
  };
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? "GET";
    calls.push(`${method} ${u.host}${u.pathname}`);
    if (u.host === "ntfy.sh") return new Response(ntfy.join("\n"));
    if (u.pathname.startsWith("/v1/auth/")) return json(200, { access_token: "jwt", expires_in: 3600 });
    if (opts.status) return json(opts.status, { detail: "forced" });
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (body) bodies.push(body);
    if (u.pathname === "/v1/webhooks" && method === "POST") {
      const h = { id: `3333333${hooks.length}-3333-4333-8333-333333333333`, url: body.url, events: body.events, is_active: true, created_at: "" };
      hooks.push(h);
      return json(201, { ...h, secret: "whsec-never-shown" });
    }
    if (u.pathname === "/v1/webhooks" && method === "GET") return json(200, { webhooks: hooks });
    const wh = /^\/v1\/webhooks\/(.+)$/.exec(u.pathname);
    if (wh && method === "DELETE") {
      hooks.splice(0, hooks.length, ...hooks.filter((h) => h.id !== wh[1]));
      return new Response(null, { status: 204 });
    }
    if (u.pathname === `/v1/vaults/${VAULT}/policies` && method === "POST") {
      const id = "44444444-4444-4444-8444-444444444444";
      policies.add(id);
      push("policy.created", id);
      return json(201, { id, vault_id: VAULT, ...body });
    }
    const pol = new RegExp(`^/v1/vaults/${VAULT}/policies/(.+)$`).exec(u.pathname);
    if (pol && method === "DELETE") {
      policies.delete(pol[1]);
      push("policy.deleted", pol[1]);
      return new Response(null, { status: 204 });
    }
    return json(500, { detail: `unmocked ${method} ${u.pathname}` });
  }) as typeof fetch;
  return { hooks, calls, bodies, policies };
}

process.env.ONECLAW_API_KEY = "test-human-key";
process.env.ONECLAW_BASE_URL = "http://mock.local";
export const envFile = () => join(mkdtempSync(join(tmpdir(), "policy-pager-")), ".env");
