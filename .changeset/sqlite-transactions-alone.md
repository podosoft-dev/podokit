---
"@podosoft/podokit": patch
---

On SQLite a statement on `database.sql` is no longer part of a transaction that something else has open with `database.sql.begin()`. Both used one connection, and SQLite counts everything that runs on a connection towards its open transaction. When that transaction was rolled back, the statement was gone with it although it had reported success: a job added with `jobs.enqueue()` meanwhile never ran.

Each transaction now has a connection of its own, as on PostgreSQL. Only what is called on the callback's `tx` belongs to it. A write on `database.sql` waits until the transaction has ended, for up to five seconds, and a read returns at once with what is committed, however long the transaction takes. With an in-memory database, in every form of its URL (`:memory:`, `sqlite::memory:`, `file::memory:`), there is one connection and every statement waits.

Check callbacks of `database.sql.begin()` for calls that do not go through `tx`. A write on `database.sql`, a second `database.sql.begin()`, or an awaited `jobs.enqueue()` in there now fails after five seconds with `SqliteBusyError`; use `tx`, or make the call after the transaction. A read on `database.sql` in there no longer sees what the transaction has written so far.

Apps on PostgreSQL are unchanged. The files are managed: `podo update` brings this to an existing app.
