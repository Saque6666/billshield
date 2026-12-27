# BillShield backend — real as of v1.2.0

## Current architecture

- **Engine:** `src/engine.mjs` — pure, dependency-free analysis (waste rules, CSV import,
  forecast, budgets, Slack preview). Shared by the server, the browser (`public/engine.mjs`
  is a copy — keep the two in sync) and the tests. All savings are labelled
  `savingKind:'estimate'`.
- **Server:** `src/server.mjs` — a zero-dependency Node `http` server (+ `pg` only when
  `DATABASE_URL` is set). Serves the PWA statically and exposes the JSON API in
  `docs/API.md`. On Vercel the same server code serves the API routes.
- **Store:** `src/store.mjs` — server-side persistence behind one interface.
  Postgres (`DATABASE_URL`) > Vercel Blob (`BLOB_READ_WRITE_TOKEN`) > local JSON file
  (`BILLSHIELD_DATA_DIR`, default `./data/billshield.json`). On Vercel serverless
  without Postgres/Blob the file backend is ephemeral and `/api/health` reports
  `persistence.ephemeral:true`.
- **Auth:** `src/auth.mjs` — real accounts. scrypt password hashing (per-user salt),
  256-bit random session tokens (only the SHA-256 hash is stored), HttpOnly cookie
  `bs_session`, 30-day expiry. One account = one workspace.
- **Cloud:** `src/cloud.mjs` — real read-only ingestion. AWS Cost Explorer
  (`GetCostAndUsage`, hand-rolled SigV4 with `node:crypto`), Azure Cost Management
  query API (client-credentials token), GCP billing export via BigQuery
  (service-account JWT, RS256). Credentials come **only from server env vars**.
  Missing creds → `{status:'needs-credentials'}` — never a fake live connection.
- **Adapters:** `src/adapters/index.mjs` — `connect()` verifies credentials with a real
  small live call; `sync()` pulls live billing rows into the workspace and records a
  scan snapshot. Slack `testAlert()` really POSTs when a webhook is saved, otherwise
  it is labelled preview-only.
- **Client state:** `localStorage` (`billshield.v1`) is now the **offline cache only**.
  When logged in, `public/app.js` syncs the workspace to/from the server on load and
  on every save. Logged-out use is unchanged.

## Provisioning status (27 Dec 2026)

- **Vercel Blob store `billshield-data` provisioned** — id `store_gvKbus1HCkPomKx6`,
  region `iad1`. **Not yet connected to the project** — connecting sets the
  `BLOB_READ_WRITE_TOKEN` env var, and the connector available here cannot set env
  vars (no reviewed permission binding). **Ace step:** in the Vercel dashboard go to
  Storage → `billshield-data` → Connect to project `billshield-cloud` (tick
  "Add read-write token"), or run:
  `vercel storage connect billshield-data --project billshield-cloud --add-rw-token`
  then redeploy. Until then the live site runs on the ephemeral file backend and
  `/api/health` says so.
- **Vercel Postgres: NOT provisioned.** Vercel Postgres now comes through the
  Vercel Marketplace (Neon) as an install — a Marketplace account/purchase step
  that needs Ace. The code path is complete and tested in shape: set `DATABASE_URL`
  (Neon/Supabase/Vercel Postgres connection string) and the store auto-switches to
  Postgres with schema auto-created on first use (`src/store.mjs` `PostgresStore`).
  No code change is needed — only the env var.

## Environment variables (server only — never in the browser)

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string. Enables the durable Postgres store. |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob token. Enables the durable Blob store. Set by connecting the `billshield-data` store. |
| `BILLSHIELD_DATA_DIR` | File-store directory (default `./data`). Local/self-hosted only. |
| `BILLSHIELD_SESSION_SECRET` | Reserved for future signed sessions; current sessions are random tokens, no secret needed. |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` (+ optional `AWS_SESSION_TOKEN`, `AWS_REGION`, default `us-east-1`) | Read-only AWS billing. Use a least-privilege policy (e.g. `AWSBillingReadOnlyAccess` + `ec2:Describe*`); remediation also needs `ec2:StopInstances` + `ec2:CreateTags` only if Ace wants to execute fixes. |
| `AZURE_TENANT_ID` / `AZURE_CLIENT_ID` / `AZURE_CLIENT_SECRET` / `AZURE_SUBSCRIPTION_ID` | Azure service principal with Cost Management Reader. |
| `GCP_SERVICE_ACCOUNT_JSON` / `GCP_BILLING_TABLE` | GCP service-account JSON (billing viewer) + BigQuery table `project.dataset.gcp_billing_export_v1_XXXX`. |

## Adapter contract

```js
{ id, name, kind,           // 'cloud' | 'alert'
  connect(config) -> {ok, detail, status},  // REAL verification against the provider
  disconnect()    -> {ok, detail},
  sync()          -> {ok, status, rows, source}, // live billing pull
  testAlert(analysis, budget) -> {ok, sent, preview} }
```

## Still to build (honest list)

1. **Connect the Blob store / provision Postgres** (Ace step above) — the one step
   standing between the live site and durable accounts.
2. **Scheduled scans:** a cron/worker that syncs each connected account, stores the
   snapshot, and posts to Slack when `budgetStatus` flips to `warning`/`over` or a
   new `critical` finding appears.
3. **Azure/GCP remediation** (AWS `stop-instance`/`tag` exist, dry-run by default).
4. **Auth hardening:** email verification, password reset, OAuth.
5. **Utilisation-aware live sync:** pull CloudWatch/Azure Monitor/GCP metrics so
   synced rows get real CPU/GPU utilisation instead of `utilisation:'unknown'`.

## What not to change

- The waste rules and the one-finding-per-resource (no double-counting) invariant —
  it is covered by tests in `test/engine.test.mjs`.
- The engine's zero-dependency, pure-function shape — it is what lets the browser run
  the same analysis offline as the server.
- Credentials never enter the browser or the database; savings stay labelled estimates.
- Credit stays **SAQUE** only; no founder full name anywhere in the product.
