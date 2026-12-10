---
"@podosoft/podokit": minor
---

Put Lucide icons before the labels of the generated web screens: page titles, card and section titles, Settings and notifier tabs, the account page's section menu, categorical status badges (user status, email verification, two-factor, connected accounts, notification targets, rules, and deliveries), alerts on the sign-in pages, and the landing, maintenance, and account page links. The new `#lib/components/label-icon.svelte` draws them (`page`, `section`, or `inline` size) and hides each icon from assistive technology, so the words stay the accessible name. A module's admin Settings tab and account page section can now carry an `icon`, and the notifier's do. The social login dialog now uses the same link icon as the account page's connected accounts, so the fingerprint stays with passkeys.
