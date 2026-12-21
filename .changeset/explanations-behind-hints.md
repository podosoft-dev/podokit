---
"@podosoft/podokit": minor
---

The account, teams and settings screens that PodoKit manages show less explanatory text. What a thing is and why it is there now opens from a circled i beside its name; a state, a limit, the meaning of an empty field, a warning and a way to get a required value stay on the screen; a text that only repeated its title is gone.

The pages that a new app owns follow the same rule: the settings, general settings and organizations pages. Existing apps do not get owned files, so their copies keep the older texts and the messages they read are still there; `podo diff` shows the change. One message changes for them as well: the line under the title of the settings page described the sign-in features on every tab, and says now that the settings apply to the whole site (a new app has no such line).

If your app reads or overrides these messages, check them:

- removed: `organizations.teamsDesc`, `teams.subtitle`, `general.themePreset`, `settings.notifier.targetSecretHelp`
- shortened to the part that stays on the screen: `general.appearanceDesc`, `general.accentColorHint`, `settings.appFlags.subtitle`, `settings.notifier.deliveriesDescription`, `settings.notifier.ruleThrottleHint`
- shortened to the part behind the circled i: `settings.notifier.secretHelp`, `settings.notifier.interactiveHelp`, `account.notifications.telegramDescription`
- reworded: `settings.subtitle`
- shortened, in an existing app's own pages too: `general.faviconHint`, `settings.autoLogoutDialogDesc`
- added: `common.helpFor`, `general.infoHelp`, `general.infoOptional`, `organizations.help`, `settings.notifier.emptyFieldsHint`, `settings.notifier.deliveriesRetryHelp`, `settings.notifier.ruleThrottleHelp`, `settings.notifier.interactiveNote`, `account.notifications.telegramAccess`
