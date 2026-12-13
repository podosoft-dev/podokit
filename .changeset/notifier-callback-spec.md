---
"@podosoft/podokit": patch
---

The notifier's Telegram spec no longer fails by chance. It checked that a button's callback id does not contain the payload's order number `42`, but the id is 16 random base64url characters and contains `42` in about one run in 270. The payload now carries a reference longer than the id, and the spec checks for that, so it fails only when the payload actually leaks into the button.
