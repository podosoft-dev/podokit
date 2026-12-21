---
"@podosoft/podokit": patch
---

Line endings no longer count as an edit. In a working copy that Git checked out with CRLF, as it does on Windows with `core.autocrlf=true`, `podo update` took every file for one that you had edited, `podo remove` kept the files of the module for the same reason, and `podo diff` showed whole files as changed. They now compare the text alone, and a file that PodoKit writes again keeps the line endings it has.

A file that is not UTF-8 text is no longer merged or changed in part, which had replaced the bytes that are not. `podo update` keeps it and lists it with the reason. `podo add`, `podo remove`, and `podo locale activate` stop before they write anything and name it.
