---
"@podosoft/podokit": minor
---

The account, teams and settings screens that PodoKit manages show less explanatory text. What a thing is and why it is there now opens from a circled i beside its name; a state, a limit, the meaning of an empty field, a warning and a way to get a required value stay on the screen; a text that only repeated its title is gone.

If your app reads or overrides these messages, check them:

- removed: `organizations.teamsDesc`, `teams.subtitle`, `general.themePreset`, `settings.notifier.targetSecretHelp`
- shortened to the part that stays on the screen: `general.appearanceDesc`, `general.accentColorHint`, `settings.appFlags.subtitle`, `settings.notifier.deliveriesDescription`, `settings.notifier.ruleThrottleHint`
- shortened to the part behind the circled i: `settings.notifier.secretHelp`, `settings.notifier.interactiveHelp`, `account.notifications.telegramDescription`
- added: `common.helpFor`, `settings.notifier.emptyFieldsHint`, `settings.notifier.deliveriesRetryHelp`, `settings.notifier.ruleThrottleHelp`, `settings.notifier.interactiveNote`, `account.notifications.telegramAccess`
