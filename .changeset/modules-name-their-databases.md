---
"@podosoft/podokit": minor
"@podosoft/podokit-module-blog": patch
"@podosoft/podokit-module-analytics": patch
---

A module can say which providers it works with: `supportedProviders` in `module.manifest.json`, such as `{ "database": ["postgres"] }`. `podo add` refuses the module in a project with another one, also when a module you add requires it, and `podo provider set` refuses to switch to one that an installed module does not support. Both stop before anything is written, and say what to do.

The blog and analytics modules declare PostgreSQL. Their migrations use PostgreSQL's types and functions, so on SQLite `podo add blog` succeeded and `migrate:all` failed afterwards.
