---
"@podosoft/podokit": patch
---

The type checks of a generated app (`tsc` for the API and `svelte-check` for the web app) now run on Node.js when the `node` on PATH is 22.17 or newer, so `bun run lint` needs far less memory in a large app. Without Node.js, or with an older one, they run on Bun as before. The choice is made by the new managed file `scripts/type-check.mjs`.
