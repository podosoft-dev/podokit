---
"@podosoft/podokit": patch
---

`docs/providers.md` has a section on a SQLite connection of your own, and its TypeORM sample works. TypeORM sets a busy timeout of five seconds by itself, so the advice to leave it at 0 was not enough: a save that met a transaction of `database.sql` stopped the whole API for that long and was then lost. The sample sets `timeout: 0`. It also keeps the statements of other requests out of an open transaction, where a rollback took them back: TypeORM gives every caller the same connection. CI runs the sample in a generated app.

The API notices such a timeout. When it stood still for more than a second during a transaction of `database.sql`, it logs one line, once, that begins with `[database] The API stood still` and says what to set.
