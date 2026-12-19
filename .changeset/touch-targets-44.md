---
"@podosoft/podokit": patch
---

On a touch screen (`pointer: coarse`) the page header's back button, the language and theme buttons, the sort buttons in a table head, and the items of a select are at least 44 px high. They keep their size for a mouse, and a table head stays 36 px. The rules are in managed files, the one for select items in `app.css`: `podo update` brings this to an existing app.
