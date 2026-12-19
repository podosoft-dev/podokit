---
"@podosoft/podokit": patch
---

The page buttons of every `DataTable` stay in view on a phone. They were in the table's footer and scrolled sideways with the columns of a table that is wider than the screen; they are now below the part that scrolls, inside the same frame.

If a browser test of your app looks for the pager inside the table, look inside `[data-slot="data-table"]`, the frame around both. `data-table.svelte` is managed: `podo update` brings this to an existing app.
