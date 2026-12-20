---
"@podosoft/podokit": patch
"@podosoft/podokit-template-engine": patch
---

`podo remove` gives `.env.example` and `AGENTS.md` back exactly as they were before `podo add`, with your own text around the module's. It left a blank line in each of them for every module. `podo add` also no longer adds a final newline to an `.env.example` that had none.
