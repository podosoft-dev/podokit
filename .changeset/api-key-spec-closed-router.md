---
"@podosoft/podokit": patch
---

The API key specs have an `authRouterOpenToKeys` entry in `AppPaths` (`tests/helpers/app-paths.ts`), true by default. An app whose API refuses every API key on `/api/auth/*` except `/get-session` sets it to `false`: the specs then check that the organization and update calls a key makes there are refused with `API_KEY_FORBIDDEN`, instead of checking that they list organizations. Nothing changes for an app that leaves it out.
