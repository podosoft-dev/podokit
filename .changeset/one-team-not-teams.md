---
"@podosoft/podokit": minor
---

An English screen no longer says "1 teams". The counts under the lists of users, sessions, organizations, members, teams, API keys, passkeys and audit entries say "1 team" and "2 teams", and so do the lines of the migration commands (`Applied 1 migration: ...`) and the readiness check (`1 migration is pending`).

The catalogues write such a count in ICU's plural form, `{count, plural, =1 {# team} other {# teams}}`, and `fmt()` from `#lib/i18n/index.js` reads it, with the plural categories of the language (`one`, `few`, `many`) as well. Your own messages can use it; `docs/localization.md` has the details. `podo locale validate` takes it for the same placeholder as `{count}`, so translations that say `{count}` stay valid and need no change.

If your app fills one of these messages with something else than `fmt()`, change it to `fmt()`: `passkeys.total`, `organizations.total`, `organizations.teamsTotal`, `organizations.teamMembersTotal`, `teams.total`, `apiKeys.total`, `audit.total`, `users.total`, `sessions.total`, `adminSessions.total`.
