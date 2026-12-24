# BillShield — Stop Cloud Bill Shock Before It Happens
By **SAQUE** · © 2026 BillShield · SAQUE. All rights reserved.

## The problem (validated)
- Managing cloud spend is the **#1 cloud challenge for 85%** of organisations — cost has outranked security for four consecutive years (Flexera State of the Cloud 2026, 753 decision-makers).
- An estimated **29% of cloud spend is wasted** (Flexera 2026, first rise in five years, driven by GenAI/GPU workloads reaching production faster than governance).
- **$44.5B** projected global cloud infrastructure waste (Harness FinOps in Focus).
- Development environments waste ~**61%** of spend; idle GPUs are the most expensive waste category.
- Existing FinOps platforms target enterprises with dedicated FinOps teams (63% have one; SMBs largely do not) — startups/small teams get bill shock with no tooling.

## The solution
Plain-language cloud cost guardrail for AWS/Azure/GCP:
1. **Import** a CSV bill/resource export (paste, upload, sample, or manual add) — no cloud credentials, analysis on-device. Provider auto-detected from headers (AWS CUR, Azure Cost Management, GCP billing export), with per-provider templates, currency/% tolerant parsing, duplicate removal and an import report.
2. **Detect** idle compute, oversized instances, orphaned storage, idle GPUs, always-on non-production, egress, untagged resources — exactly one finding per resource (highest saving wins, no double-counting).
3. **Fix list** ranked by monthly/annual saving with plain-language fix steps and done-tracking.
4. **Budget guardrails** with 80%/100% forecast alerts + notifications, a 3-month forecast (growth assumption, breach month, optimised line) and a Slack alert preview.
5. **AI/GPU cost view** with a per-resource GPU table (utilisation, cost, waste, verdict).
6. **Reports** with CSV, JSON and Markdown export + print/PDF.
7. **Integrations** (demo/mock): AWS, Azure, GCP, Slack — connect toggles + test-alert preview, no real credentials. Real adapters plug into `src/adapters/` (see `docs/BACKEND.md`); full API in `docs/API.md`.
8. **Onboarding tour** (first visit, replayable from Help) and installable PWA with offline shell + install popup.

## Run
```bash
npm start   # http://localhost:3000
npm test    # 18 tests
```
## Honest limits
Analyses exports you provide; integrations are mock demos — BillShield does not connect to cloud accounts or auto-delete. Savings are utilisation-rule estimates — confirm with owners first. Data is localStorage-only; no accounts/backend yet (next: real read-only cloud API connectors, team workspaces, scheduled scans, live Slack alerts).
## Business model (hypothesis)
Free scan → paid guardrail per cloud account/month, % -of-savings pilot pricing, agency/MSP white-label. Pricing to validate in paid pilots.
