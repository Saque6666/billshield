# BillShield API — v1.1.0

Base: same origin as the app (local dev `http://localhost:3000`, live `https://billshield-cloud.vercel.app`).
All endpoints are JSON. No auth yet — the app is single-user, local-first; add auth before any multi-user deployment.

## Endpoints

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/health` | — | `{ok, service, version, pwa}` |
| GET | `/api/sample` | — | Sample resources + full analysis |
| POST | `/api/analyze` | `{resources[], csv?, budget?, growthPct?}` | Analysis + `budget` guardrail status |
| POST | `/api/forecast` | `{totalMonthly, wasteMonthly?, budget?, months?, growthPct?}` | `{forecast, budget}` |
| GET | `/api/integrations` | — | Mock integration list + connected state |
| POST | `/api/integrations/:id/connect` | `{}` (any config) | `{ok, detail}` — demo only |
| POST | `/api/integrations/:id/disconnect` | — | `{ok, detail}` — demo only |
| POST | `/api/integrations/:id/test-alert` | `{resources?, budget?}` | Slack alert preview (nothing sent) |

## Analysis shape (`POST /api/analyze`)

```json
{
  "resources": [{ "id": "r1", "name": "api-prod-1", "provider": "AWS", "service": "EC2 Compute", "env": "production", "monthlyCost": 1240, "cpu": 62, "gpu": null, "idleDays": 0, "attached": true, "tagged": true, "owner": "Platform", "region": "us-east-1" }],
  "findings": [{ "id": "...", "resourceId": "r1", "type": "Idle GPU", "priority": "critical", "why": "...", "fix": "...", "also": ["..."], "monthlySaving": 3570, "annualSaving": 42840 }],
  "summary": { "resourceCount": 12, "totalMonthly": 15660, "wasteMonthly": 0, "wasteAnnual": 0, "wastePct": 0, "score": 100, "grade": "A", "critical": 0, "untagged": 0, "forecastMonthly": 0, "optimizedMonthly": 0, "gpu": { "count": 2, "spend": 6850, "wasteMonthly": 0 }, "forecast": { "months": [{ "month": 1, "projected": 0, "optimized": 0, "pctOfBudget": null, "breach": false }], "breachMonth": null, "message": "..." } },
  "byProvider": { "AWS": 0 }, "byType": { "Idle GPU": 0 }, "byEnv": { "production": 0 },
  "budget": { "state": "ok|warning|over|unset", "pct": 0, "message": "..." }
}
```

## Waste rules (one finding per resource — no double-counting)

The highest-rate candidate wins; lesser candidates are listed in `also` for context only.

| Finding | Rule | Saving rate |
|---|---|---|
| Orphaned storage | unattached storage/snapshot/volume/backup | 100% |
| Idle GPU | GPU utilisation < 10% | 85% |
| Idle compute | CPU utilisation < 5% | 90% |
| Oversized instance | CPU 5–20%, not GPU | 40% |
| Non-production always-on | dev/staging/test with CPU < 30% (or unknown) | 65% |
| Egress / data transfer | service mentions egress / data transfer | 30% |
| Untagged / no owner | `tagged: false` | 5% |

## CSV import

`POST /api/analyze` accepts `{csv: "..."}`. Headers are auto-detected:
AWS CUR (`lineItem/ProductCode`, `UnblendedCost`), Azure (`CostInBillingCurrency`, `MeterName`),
GCP (`ServiceDescription`, `ProjectId`), plus the generic BillShield template. Currency symbols,
thousands separators and `%` are stripped; duplicate rows (same name + provider + service) are removed.
Use `parseCSVReport()` in `src/engine.mjs` for the import report (`provider`, `warnings`, `imported`, `skipped`, `duplicates`).
