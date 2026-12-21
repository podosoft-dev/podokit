---
"@podosoft/podokit": patch
---

`podo diff <path>` no longer recommends `podo restore` for a missing file that is yours, such as a page: `podo restore` refuses those. It says that the file is yours, and prints the template's version as a patch, so `podo diff <path> | git apply` writes it.
