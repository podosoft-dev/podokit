---
"@podosoft/podokit": patch
---

The API answers requests the client got wrong with 400 instead of 500 `INTERNAL_ERROR`. A body that is not valid JSON (Elysia's `PARSE`), a forged signed cookie, and a file of a refused type answer 400 `VALIDATION_ERROR` with a fixed message and no parser detail. A path or query value PostgreSQL cannot read as its column's type, such as `x` for a uuid id (SQLSTATE `22P02`, from Bun SQL or through TypeORM and `pg`), answers 400 `VALIDATION_ERROR` without the query in the response; SQLite is unaffected. A client error a handler throws with Elysia's `status()` keeps its status. `apps/api/src/app.ts` and `apps/api/src/database/database.ts` reach existing projects through `podo update`.
