---
"@podosoft/podokit": minor
"@podosoft/podokit-mcp": patch
---

`podo add`, `podo remove`, `podo provider set --apply`, `podo eject`, `podo restore`, and `podo update --apply` now make all of their changes or none. A `podo add` that was killed, or that met a folder it could not write, left a part of the module behind, and running it again stopped at those files as if they were your own. Now a command that fails takes back what it had written and says what stopped it. One that was killed is simply run again: it takes its earlier changes back first and ends as if it had never been cut off. Files you changed in between stay as they are and are named. Until then `podo status` and the other commands that only read tell you about it, and so do the tools of the MCP server that do the same.

Two of these commands at the same time no longer write over each other: the second one waits for the first.

`podo provider set` leaves the permissions of `apps/api/src/config/providers.ts` as they are. It made the file readable for its owner only.
