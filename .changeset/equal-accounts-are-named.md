---
"@podosoft/podokit": patch
---

When two rows of the `account` table have the same `providerId` and `accountId`, `migrate:all` still stops before it changes anything, but its message now names the table and the columns, and prints the query that shows the rows.
