---
"@podosoft/podokit": minor
"@podosoft/podokit-mcp": patch
---

`podo update --apply` no longer overwrites your edits, and no longer deletes your own files, after `podo provider set --apply` or `podo remove`. Those two commands recorded every file of the project in `.podokit/files.lock` as it was on disk. From then on an edited managed file counted as PodoKit's output, and so did every file that you had added, such as `apps/api/src/orders/orders.ts`. The next update replaced the first and deleted the second, and reported both as a clean update. An owned page that you had deleted came back.

`podo provider set`, `podo add` and `podo remove` now change the record of the files that they write themselves and leave every other one. The lock has a new version number, `"schemaVersion": 5`. In an older lock they mark the files that they write, so the next update knows those as PodoKit's.

A project whose lock is older may carry such records already. `podo update` checks it once, against the templates of the version the project is on: a file that differs from them is merged or kept, one that they do not have is left alone, and both are listed. It replaces every record by what that version generated, so a file that you change back later is not taken for PodoKit's either. It installs that version for this with npm, or with Bun where there is no npm, so the first update of every project needs the registry or `--from <templates>`; without either, `--apply` stops before it writes anything.

`podo remove` keeps an owned page of the module that you edited, where it could delete it. With an older lock it removes nothing when it cannot tell whether you edited a file, one that you ejected included, and asks for `podo update --apply` first.

The `preview_update` tool of the MCP server now gives the same report as `podo update` without `--apply`: it lists the edits that an older lock hides, and resolves the merges.
