---
"@podosoft/podokit": patch
---

`podo remove` keeps a package that the project's template declares as well. Removing the auth module took `pg` out of `apps/api/package.json`, which the API of every app on PostgreSQL needs.
