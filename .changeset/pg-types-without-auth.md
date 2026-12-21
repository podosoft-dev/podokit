---
"@podosoft/podokit": patch
---

`bun run lint` passes again in an app without the auth module. The migration lock uses `pg`, and only the auth module declared `@types/pg`. The template declares it now, and `podo update` adds it to `apps/api/package.json`; run `bun install` after it.
