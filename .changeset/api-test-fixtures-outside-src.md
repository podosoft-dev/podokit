---
"@podosoft/podokit": patch
---

Keep the generated API's unit-test fixtures out of `apps/api/src`. The shutdown, environment, and feature-flag specs wrote temporary files next to themselves, which `podo dev` syncs into the api and worker containers with `sync+restart`, so running the API unit tests restarted the development containers. The fixtures now live in `apps/api/.test-*` directories, which the specs remove and the generated `.gitignore` ignores.
