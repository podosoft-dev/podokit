---
"@podosoft/podokit": patch
"@podosoft/podokit-runtime": patch
---

Let `LocalObjectStore` store several objects at once under a folder that does not exist yet. Two puts that both found a parent folder missing both tried to create it, and the slower one failed with `EEXIST`, so its object was not stored: in an app with local storage, files a new user uploaded at the same time could fail with a 500. The store now accepts a folder another call created in the meantime, and still refuses a symbolic link or a file in its place.
