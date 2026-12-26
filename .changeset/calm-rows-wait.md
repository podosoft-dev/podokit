---
"@podosoft/podokit": patch
---

The shipped table specs (`data-table.ui.spec.ts`, `data-table-phone.ui.spec.ts`) wait for a row of data before they count its cells. While a table loads it shows one cell that spans every column, so on a slow answer they counted one cell and failed.
