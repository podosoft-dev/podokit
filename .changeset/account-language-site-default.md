---
"@podosoft/podokit": patch
---

Keep the new language specs passing on apps whose site default language is not English. `account-language.ui.spec.ts` expected the English account page after choosing *Site default*; it now reads the site default from `GET /api/site/settings` and takes the expected words from the app's own catalogs, and a new exclusive test runs the same flow with the site default set to Korean. The notifier API spec expects the notifier's own words (the target test title, the Telegram bot's replies) in the language the notifier resolves, from `notify-locale.ts`, instead of English. Run `podo update` to receive the managed spec files.
