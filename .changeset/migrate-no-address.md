---
"@podosoft/podokit": patch
---

A migration command that fails now prints one short line: a reason and the error code. `migration:run` (and `src/migrate.ts` with the auth module) prints `the database could not be reached (ECONNREFUSED)` when the database is down, and `the connection to the database failed (CODE)` for any other failure to connect, look up the host, or set up TLS. When PostgreSQL refuses the connection it prints a fixed sentence and the SQLSTATE: `the database refused the login (28P01)` for a refused login (class 28), `the database to connect to does not exist (3D000)`, `the database has no free connection (53300)`, `the database denied a permission (42501)`, and `the database refused the connection (CODE)` for any other error the server marks `FATAL`. Any other failure, such as a migration's own SQL error, prints its message and code, for example `relation "todos" already exists (42P07)`.

These files are managed: `podo update` brings this to an existing app.
