---
"@podosoft/podokit": patch
---

The API keeps running when PostgreSQL ends a connection of the auth module's pool, as it does when the database stops or restarts (SQLSTATE 57P01). The pool now logs one line with the error code and no connection details, `[auth] PostgreSQL closed a database connection (57P01); the next query opens a new one`, and the next query opens a new connection. This covers a connection that is idle and one held for a query or a transaction.

The auth module's files are managed: `podo update` brings this to an existing app.
