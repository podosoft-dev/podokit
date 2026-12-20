---
"@podosoft/podokit": patch
"@podosoft/podokit-module-blog": patch
---

The managed browser specs no longer find a tab, a button, or a message by its Korean name. An app that keeps Korean out of its public code failed its own check on them. They use the value of the tab, or read the words from the app's message catalogs with the new `tests/helpers/words.ts`, so they also hold for an app that changed a translation or added a language. Korean is left only in the specs that are about it: languages, dates, and names without Latin letters.
