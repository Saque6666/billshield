# BillShield backend — how to go from demo to real (v1.1.0)

## Current architecture (no backend yet — by design)

- **Engine:** `src/engine.mjs` — pure, dependency-free analysis (waste rules, CSV import,
  forecast, budgets, Slack preview). Shared by the server, the browser (`public/engine.mjs`
  is a copy — keep the two in sync) and the tests.
- **Server:** `src/server.mjs` — a zero-dependency Node `http` server. Serves the PWA
  statically and exposes the JSON API in `docs/API.md`. On Vercel the static files are
  served directly and the API routes are the same server code.
- **Client state:** `localStorage` only (`billshield.v1` resources/budget/done, `billshield.integrations`
  demo connections, `billshield.tourDone`, `billshield.installCooldown`). No accounts, no tracking.
- **Adapters:** `src/adapters/index.mjs` — every integration is a **mock** today. No credentials
  are collected or stored, no live cloud/Slack calls are made. The adapter contract is the
  seam where real backends plug in.

## Adapter contract

```js
{ id, name, kind,           // 'cloud' | 'alert'
  connect(config)    -> {ok, detail},   // store credentials securely, verify read-only access
  disconnect()       -> {ok, detail},
  testAlert(analysis, budget) -> {ok, preview} }
```

## Going live, in order

1. **Persistence:** move state from `localStorage` to a database (e.g. Postgres/Supabase)
   behind auth; keep the same resource/finding JSON shapes so the client barely changes.
2. **Read-only cloud adapters:** replace `aws`/`azure`/`gcp` mock `connect()` with real
   SDK calls — AWS Cost Explorer `GetCostAndUsage` + EC2/EBS inventory, Azure Cost
   Management exports, GCP Billing BigQuery export. Read-only IAM roles only; never
   request write/delete permissions (BillShield never deletes resources).
3. **Scheduled scans:** a cron/worker that pulls the latest export per connected account,
   runs `analyze()`, stores the snapshot, and emits alerts when `budgetStatus` flips to
   `warning`/`over` or a new `critical` finding appears.
4. **Slack adapter:** replace the `testAlert` preview with a real webhook POST of
   `slackAlertPreview()` output. Same payload shape, same channel.
5. **Auth + teams:** add workspace scoping so findings/budgets are per-team, not per-browser.

## What not to change

- The waste rules and the one-finding-per-resource (no double-counting) invariant —
  it is covered by tests in `test/engine.test.mjs`.
- The engine's zero-dependency, pure-function shape — it is what lets the browser run
  the same analysis offline as the server.
- Credit stays **SAQUE** only; no founder full name anywhere in the product.
