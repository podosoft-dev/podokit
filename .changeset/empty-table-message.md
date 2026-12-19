---
"@podosoft/podokit": patch
---

On a phone the message of an empty `DataTable` is whole. It was one line centred on the table, so a longer one (the notifier's rules) was cut at both ends, and so was a short one in a table whose headers alone are wider than the screen (organizations). It now has the width of the visible part, wraps, and stays in place while the columns scroll. `data-table.svelte` is managed: `podo update` brings this to every table of an existing app.
