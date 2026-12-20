---
"@podosoft/podokit": patch
---

The first `bun run migrate:all` on a new database now creates the unique index on `providerId` and `accountId` of the `account` table, with PostgreSQL and with SQLite. Until now it came with the second one. An existing database gets it as before, by the next `migrate:all`.
