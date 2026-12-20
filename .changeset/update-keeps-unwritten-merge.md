---
"@podosoft/podokit": patch
---

`podo update --apply` no longer reports "1 merged" for a file it did not change. When the version of the project is the version of the CLI, the CLI's own templates are the base of the merge. If the template of a file you edited is not the one the project records, as with a build of the CLI between two releases, base and target are the same and the merge has nothing to add. The file was counted as merged, recorded as up to date, and the template's change was never offered again.

The plan and the result now list it as kept, with the reason and the way to get the change: `podo diff <file>` shows it, and `podo update --from <templates>` merges with the templates the project was made with. The project keeps its record of the old template until then, so a later version merges the change as well.
