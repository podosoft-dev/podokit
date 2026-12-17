---
"@podosoft/podokit": patch
---

The browser test for the Teams page honours `accountMenu` in `tests/helpers/app-paths.ts`. In an app that declares no account menu it waited for one and timed out; it now opens `/teams` directly there, and opens the menu on the declared page otherwise.
