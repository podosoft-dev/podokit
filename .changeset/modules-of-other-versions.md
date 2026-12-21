---
"@podosoft/podokit": patch
---

`podo update` and `podo add` compare the files of a module with the version that added it. A module that a newer CLI had added to a project of an earlier version was compared with the earlier one, so merging your edit to one of its files could leave conflict markers on lines that you had not changed.

When the version of one module cannot be installed, only that module's files wait: each one that may hold your edits stays as it is and is listed with the reason, and the rest of the project is updated. `--from <templates>` no longer needs the registry for a module whose files you did not edit.

On a machine without npm, `podo update` and `podo add` install earlier versions with Bun. When there is neither, they say so.
