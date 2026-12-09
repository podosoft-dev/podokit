---
"@podosoft/podokit": patch
---

`podo dev watch` starts a dependency that Compose Watch recreated but left stopped. When Watch rebuilt a service, for example web after `apps/web/package.json` changed, it also recreated each dependency whose container differed from the configuration Watch had loaded, such as an API container that `podo dev up -d` created after `.env.docker` changed, and then started only the rebuilt service, so the API stayed down until it was started by hand. Watch now starts such a dependency as soon as the service that depends on it starts, waits for it to run, and says to restart `podo dev watch` after changing the configuration.
