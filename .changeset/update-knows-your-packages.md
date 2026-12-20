---
"@podosoft/podokit": patch
---

When a new version of a module starts to declare a package, a script, or an `.env.example` line that you already have, `podo update` now records that it is yours, as `podo add` does. `podo remove` then leaves it in your project. Where the recorded version of a module cannot be installed, nobody can tell its packages from yours, and they all stay.
