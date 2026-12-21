---
"@podosoft/podokit": patch
---

The auth module's PostgreSQL pool has `setConnectionLossReport(report)`. An app that logs a lost connection itself calls it on `postgresPool` (from `apps/api/src/auth/db.ts`) with its own function, or with one that does nothing, so a loss is logged once, instead of replacing the pool's private `report` field. The function gets the finished line, and as its second argument the `code` and a `reason` for a log that keeps them as fields. The default stays one `console.warn` line per lost connection. The file is managed: `podo update` brings this to an existing app.
