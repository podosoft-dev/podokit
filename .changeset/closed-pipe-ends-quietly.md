---
"@podosoft/podokit": patch
---

`podo update | head` no longer ends with a Node.js stack trace and `EPIPE`. When the program that reads the output stops, the command finishes without it and ends with its own exit code, so `podo update --apply | head` still writes every file.
