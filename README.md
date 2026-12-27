# BillShield — Stop Cloud Bill Shock Before It Happens
By **SAQUE** · © 2026 BillShield · SAQUE. All rights reserved.

## The problem (validated)
- Managing cloud spend is the **#1 cloud challenge for 85%** of organisations — cost has outranked security for four consecutive years (Flexera State of the Cloud 2026, 753 decision-makers).
- An estimated **29% of cloud spend is wasted** (Flexera 2026, first rise in five years, driven by GenAI/GPU workloads reaching production faster than governance).
- **$44.5B** projected global cloud infrastructure waste (Harness FinOps in Focus).
- Development environments waste ~**61%** of spend; idle GPUs are the most expensive waste category.
- Existing FinOps platforms target enterprises with dedicated FinOps teams (63% have one; SMBs largely do not) — startups/small teams get bill shock with no tooling.

## The solution (v1.2.0 — real, not mock)
Plain-language cloud cost guardrail for AWS/Azure/GCP:
1. **Real accounts** — sign up / log in (Settings). Passwords are scrypt-hashed server-side; sessions are HttpOnly cookies. Your workspace (resources, budget, fix progress, scans) persists server-side and syncs across devices. Without an account the app still works from the on-device cache.
2. **Real cloud cost ingestion** — read-only live sync: AWS Cost Explorer (`GetCostAndUsage`, SigV4-signed), Azure Cost Management query API, GCP billing export via BigQuery. Credentials live **only as server env vars** — never in the browser, never in the database. Without credentials an integration honestly reports `needs-credentials`; it never fakes a live connection.
3. **Real billing CSV parsing** — AWS CUR, Azure Cost Management and GCP billing exports (plus the BillShield template), with provider detection, currency/% tolerant parsing, duplicate removal and an import report. The detected provider is stamped on rows that carry no provider column.
4. **Detect** idle compute, oversized instances, orphaned storage, idle GPUs, always-on non-production, egress, untagged resources — exactly one finding per resource (highest saving wins, no double-counting). All savings are labelled **estimates** (`savingKind:'estimate'`) — utilisation-rule estimates, not measured bills.
5. **Real remediation (gated)** — `POST /api/remediate` supports AWS `stop-instance` and `tag` only, dry-run by default, real execution only with `confirm:true`, only against real AWS resource ids (`i-…`, `vol-…`, `snap-…`). BillShield never deletes anything.
6. **Real Slack alerts** — save a webhook URL and test alerts really POST to that channel; without one they are labelled preview-only.
7. **Fix list** ranked by monthly/annual saving with plain-language fix steps and done-tracking.
8. **Budget guardrails** with 80%/100% forecast alerts + notifications, a 3-month forecast (growth assumption, breach month, optimised line) and a Slack alert preview.
9. **AI/GPU cost view** with a per-resource GPU table (utilisation, cost, waste, verdict).
10. **Reports** with CSV, JSON and Markdown export + print/PDF, plus server-side scan snapshots (`GET /api/scans`).
11. **Onboarding tour** (first visit, replayable from Help) and installable PWA with offline shell + install popup.

## Run
```bash
npm start   # http://localhost:3000
npm test    # 26 tests
```

## Persistence — what is real vs still ephemeral
| Backend | When | Durable? |
|---|---|---|
| Postgres (`DATABASE_URL`) | env var set | Yes — production path. Provision via Vercel Marketplace (Neon) — see `docs/BACKEND.md`. |
| Vercel Blob (`BLOB_READ_WRITE_TOKEN`) | store connected | Yes — a `billshield-data` Blob store is provisioned (id `store_gvKbus1HCkPomKx6`); connect it to the project to wire the token. |
| File (`BILLSHIELD_DATA_DIR`, default `./data`, `/tmp` on Vercel) | otherwise | Yes locally / self-hosted. **Ephemeral on Vercel serverless** — `/api/health` reports `persistence.ephemeral:true` in that case. |

Live deployment currently has **no Postgres/Blob backend wired** (connecting the store needs a Vercel dashboard step — see `docs/BACKEND.md`), so accounts and scans on the live site are ephemeral until that step is done. The app says so on the Settings page and in `/api/health` — it never pretends otherwise.

## Honest limits
- Live cost rows from cloud APIs carry **no utilisation data** (`utilisation:'unknown'`), so idle/oversized detection on synced rows is limited — import a CUR/CSV export with utilisation columns for full idle detection.
- Savings are utilisation-rule **estimates** — confirm with owners first.
- Remediation is AWS-only (`stop-instance`, `tag`), dry-run by default; Azure/GCP remediation is not built yet.
- No email verification, password reset or OAuth yet; no scheduled scans yet (sync is on-demand from Integrations).
- Cloud credentials must be set by whoever runs the server (Ace) as env vars — see `docs/BACKEND.md` for the exact list.
## Business model (hypothesis)
Free scan → paid guardrail per cloud account/month, % -of-savings pilot pricing, agency/MSP white-label. Pricing to validate in paid pilots.
