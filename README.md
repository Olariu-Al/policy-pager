# policy-pager

**A phone push whenever access changes in your [1Claw](https://1claw.co) org.** `policy-pager subscribe` registers 1Claw
webhooks for `policy.created`, `policy.deleted` and `approval.created` that deliver to a random [ntfy.sh](https://ntfy.sh)
topic. Install the ntfy app, subscribe to the topic, and a new or removed policy pages you.

![policy-pager demo: subscribe, list, test, remove](docs/demo.gif)

## How 1Claw is used

| 1Claw feature | Where | Endpoint |
|---|---|---|
| Org webhooks: one per event, delivered to ntfy | `subscribe()` in `src/policy-pager.ts` | `POST /v1/webhooks` |
| Webhook list and removal (`remove all` drops this topic's webhooks) | `list()`, `remove()` | `GET /v1/webhooks`, `DELETE /v1/webhooks/:id` |
| Access policies as the paged event: `test` grants and revokes a read-only policy | `test()` | `POST /v1/vaults/:id/policies`, `DELETE /v1/vaults/:id/policies/:pid` |
| Human `1ck_` key (webhooks are human-only) | `main()` | `POST /v1/auth/api-key-token` |
| 402 = stop, never retried | `must()` | any |

1Claw's webhook body for policy events is only `{vault_id, policy_id}`: it has no event name. So each event gets its
own webhook, and the URL's `?title=<event>` becomes the ntfy notification title. The webhook signing secret is not
used, ntfy cannot verify it; the topic name is the only protection, so it is random, kept in `.env`, and masked in output.

## Commands

```text
policy-pager subscribe [--topic t] [--events policy.created,policy.deleted,approval.created]
policy-pager list
policy-pager remove <webhook-id | all>
policy-pager test      # throwaway read-only policy on policy-pager-test/**, deleted at once; shows what ntfy received
```

Allowed events: `policy.created`, `policy.deleted`, `approval.created`, `approval.decided`. Anything else is refused
before a call is made.

## Setup

```bash
npm ci
cp .env.example .env     # ONECLAW_API_KEY = a human 1ck_ key; ONECLAW_VAULT_ID + PAGER_TEST_AGENT_ID for `test`
node src/policy-pager.ts subscribe
```

Node 22.18+. `subscribe` writes `PAGER_NTFY_TOPIC` to `.env`; open it in the ntfy app. No agents or vaults are created.

## Tests

`npm test` runs 7 mocked tests (in-memory fake of 1Claw and ntfy, no network). `npm run smoke` is the one live test
(`ONECLAW_SMOKE=1`, about 15 1Claw calls): it subscribes, runs `test`, and removes its own webhooks.

Needs a Pro account (webhooks). Free-tier behaviour was not checked. Webhook body has no signature check, so anyone who
learns the topic can post fake pages: treat it like a password. MIT.
