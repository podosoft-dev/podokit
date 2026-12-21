---
"@podosoft/podokit": minor
"@podosoft/podokit-mcp": patch
---

`podo add` no longer replaces a managed file that you edited. `podo add admin-dashboard` brings its own version of five files that every project already has, among them `apps/web/src/hooks.server.ts`, and wrote them over your edits without a word. It now treats them as `podo update` does: the edit is merged into the module's version and the file is named. When both change the same lines, `podo add` writes nothing at all, names the files, and says what you can do: `podo restore` and make the edit again, or `podo eject` and keep yours. A package version that you changed stays too, for example `pg` with `podo add auth`, where the module asks for the one of the template.

`podo add` also decides about every file before it writes the first one. It used to stop in the middle when it met a file of your own or a missing marker comment, and left part of a module behind, for example 14 files without their wiring.

`podo remove admin-dashboard` gives those five files back as they were without the module, with your edits merged in. It deleted them, edited or not, and the project no longer had its request hook. It removes nothing when an edit does not merge.

`podo provider set` says in its preview what `--apply` would refuse, and no longer writes over an edited `apps/api/src/config/providers.ts` that you had ejected. Run `podo restore` on that file first.

For a project without edits `podo add` writes the same files as before. The `add_module` tool of the MCP server follows the same rules and reports merged files.
