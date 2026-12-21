---
"@podosoft/podokit": minor
---

An app with a module that works on PostgreSQL only, such as blog or analytics, refuses `DATABASE_PROVIDER=sqlite` by itself. `podo add` and `podo provider set` checked the project's provider, but the variable selects another one when the app starts, and nothing checked that: the migrations failed half way on a new SQLite file. The API and the migration commands now stop with the same message before they create or write anything.

The CLI writes what each installed module supports, from `supportedProviders` in its manifest, into the managed `apps/api/src/config/module-providers.ts`. This holds for every capability and for external modules too. `podo update` brings it to an existing app.
