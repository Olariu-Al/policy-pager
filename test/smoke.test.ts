// The one live test (ONECLAW_SMOKE=1, human key in .env). About 15 1Claw calls plus ntfy.sh.
// Subscribes (3 webhooks), runs the paging test, then removes its own webhooks so nothing is left paging.
import { test } from "node:test";
import assert from "node:assert/strict";
import { main } from "../src/policy-pager.ts";

test("live: subscribe, test shows both pages, remove", { skip: process.env.ONECLAW_SMOKE !== "1", timeout: 120_000 }, async () => {
  delete process.env.PAGER_NTFY_TOPIC; // a fresh random topic, appended to .env
  const lines: string[] = [];
  const log = (s: string) => lines.push(s);
  assert.equal(await main(["subscribe"], log), 0);
  const ids = [...lines.join("\n").matchAll(/webhook ([0-9a-f-]{36})/g)].map((m) => m[1]);
  assert.equal(ids.length, 3);
  try {
    assert.equal(await main(["test"], log, 5000), 0);
    console.log(lines.filter((l) => l.includes("ntfy ")).join("\n"));
  } finally {
    for (const id of ids) await main(["remove", id], log);
  }
});
