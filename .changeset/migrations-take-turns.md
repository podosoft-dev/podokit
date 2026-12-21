---
"@podosoft/podokit": minor
---

Two `migrate:all` commands that run at the same time, such as those of two overlapping deployments, now take turns. Before, they ran into each other: on a new PostgreSQL database one of the two failed every time, with `duplicate key value violates unique constraint "pg_type_typname_nsp_index"` or `relation "user" already exists`, and on a new SQLite file one failed with `database is locked`. The later command now says that it waits (`Waiting for another migration command on this database to end` on PostgreSQL, `Waiting for another process to finish writing to the SQLite database` on SQLite), waits until the first has ended, without a limit on PostgreSQL, and finds only what is still to do. `migration:run` and `migration:revert` take part as well. The TypeORM CLI and the commands of earlier versions do not. `docs/modules.md` has a query that names the connection a command waits for.

On PostgreSQL the whole run, Better Auth's schema and the application's migrations, holds an advisory lock on a connection of its own, so a command needs one more connection than before. The lock is gone when the command's process dies. When only that connection is lost, the command says so in one line, finishes the step it is on, and takes the lock again before the next one. On SQLite each step takes the write lock first and looks again at what is still to do, and it waits up to a minute for another process instead of failing at once, also when it commits.

`withMigrationLock()` in `apps/api/src/database/migration-lock.ts` passes the lock to its callback. A migration command of your own with several steps can call `await lock.keep()` between them.

The files are managed: `podo update` brings this to an existing app.
