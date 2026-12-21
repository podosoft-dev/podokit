---
"@podosoft/podokit": patch
---

Keep file paths inside the project. The commands that change a project now stop, without changing anything, at a path that leads out of it, also through a link. If a folder of your project is a link to another place, `podo eject` the files behind it that PodoKit manages.
