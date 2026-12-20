---
"@podosoft/podokit": minor
---

`podo update` merges a `package.json` entry by entry and no longer line by line. A module that started to declare a package which you had already left conflict markers in the file, or the package twice when you keep the list sorted, and a package added next to one that the template raised was a conflict too. Each script, package, and other key is now merged by itself, and your order and formatting stay.

Where you and the template changed the same entry in different ways, yours stays. The file still counts as a conflict, and the preview and the result name the entry with both values. A `package.json` that is not valid JSON is kept and listed. Correct it before `--apply`, or have it merged later with `--from <templates>`.
