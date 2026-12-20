---
"@podosoft/podokit": patch
---

`podo update` now says when it brings back a managed file that you had deleted or moved. It listed such a file as "new in this version". The file is still written again, because PodoKit manages it, and the output names it after `--apply`. To keep it away, run `podo eject <path>` and delete it after that.
