---
"@podosoft/podokit": patch
---

`podo add --adopt` no longer replaces a managed file that you edited. It merges your edit into the module's version, as `podo add` does without the option, and when that is not possible it writes nothing and names the file. Files of your own at the paths that the module manages are replaced as before, and the output now says so.
