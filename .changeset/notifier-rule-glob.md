---
"@podosoft/podokit": patch
---

Notification rules are now matched by a single pass over the pattern and the event name, so `notify()` takes time bounded by their lengths whatever the pattern holds. What a rule matches does not change: `*` still stands for any run of characters except a line break.

The notifier's files are managed: `podo update` brings this to an existing app.
