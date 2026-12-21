---
"@podosoft/podokit": minor
---

On SQLite a statement on `database.sql` is no longer part of a transaction that something else has open with `database.sql.begin()`. Both used one connection, and SQLite counts everything that runs on a connection towards its open transaction. When that transaction was rolled back, the statement was gone with it although it had reported success: a job added with `jobs.enqueue()` by another request meanwhile never ran.

Each transaction now has a connection of its own, as on PostgreSQL. A write that something else makes on `database.sql` waits until the transaction has ended, for up to five seconds, and a read returns at once with what is committed, however long the transaction takes. With an in-memory database, in every form of its URL (`:memory:`, `sqlite::memory:`, `file::memory:`), there is one connection and every such statement waits.

What the callback of a transaction itself calls on `database.sql` is part of it, as before: a write, `jobs.enqueue()` with the jobs-local module, `notify()`, and every function it awaits see the transaction's rows and are gone after a rollback. Two things are new there. A job that the callback adds starts after the commit, where the queue could take it before. A second `database.sql.begin()` in the callback is a savepoint of the first, where it waited for ever. A call that nobody awaits and that comes after the end of the transaction stands on its own.

This is not how PostgreSQL works: there such a call uses another connection, does not see the transaction's rows, and stays after a rollback. Use `tx`, and enqueue and notify after the transaction, in code that must do the same on both.

Up to eight transactions can be open at once. One more waits for up to five seconds, and fails then with a message that says that all connections are in use.

Apps on PostgreSQL are unchanged. The files are managed: `podo update` brings this to an existing app.
