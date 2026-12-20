---
"@podosoft/podokit": patch
---

`podo remove` reads and checks everything before it deletes the first file. With a `package.json` that was not valid JSON it stopped half way, after it had deleted the files of the module. Now nothing changes, and the message names the file that cannot be read. `podo add`, `podo provider set`, `podo eject`, and `podo restore` name it as well. The same goes for a folder where PodoKit has a file.
