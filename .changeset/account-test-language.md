---
"@podosoft/podokit": patch
---

Two browser tests choose English before they look for English labels: the account page's test for a key's organization, and the login page's resend-verification test. In an app whose default language is not English they waited for a button that was never there and timed out.
