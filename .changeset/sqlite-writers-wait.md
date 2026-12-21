---
"@podosoft/podokit": minor
---

An app on SQLite no longer refuses a write, or stops answering, because another connection of the same process has a transaction open. A sign-up that met one was refused with `422 FAILED_TO_CREATE_USER`; a job, a setting, or any other write through `database.sql` blocked the whole API for five seconds and was then refused with `SQLITE_BUSY`. Such a write now waits on a timer and tries again, for up to five seconds, while the API keeps answering. After that it fails with `SqliteBusyError`, which keeps the code `SQLITE_BUSY` and says what to do. `query.cancel()` ends the wait, and the statement is not stored.

A text with several statements is not tried again, because the first of them may be stored already: it now fails at once with `SQLITE_BUSY` when another connection holds the lock, where it waited up to five seconds and stopped the API for that long. Put such statements in `database.sql.begin()`, which waits. A `;` inside quotes or a comment, or at the end, does not make one statement several.

On SQLite `database.sql.begin()` now runs `BEGIN IMMEDIATE`: it waits for the write lock before its callback starts, so nothing inside the callback is refused. A transaction that only reads can ask for `sql.begin("deferred", ...)`.

An application with a SQLite connection of its own, such as TypeORM's, gets the same with `whileSqliteBusy()` and `beginSqliteTransaction()` from `apps/api/src/database/sqlite-wait.ts`; see "A SQLite connection of your own" in `docs/providers.md`. That connection needs a busy timeout of 0, which TypeORM does not have by default: `timeout: 0` in its options.

Apps on PostgreSQL are unchanged. The files are managed: `podo update` brings this to an existing app.
