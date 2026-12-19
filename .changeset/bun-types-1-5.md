---
"@podosoft/podokit": patch
---

`bun run lint` passes again in an app that installs `@types/bun` 1.5.0. These declarations say that a child process stopped by a signal has no exit code, and the auth module's `admin-emails.spec.ts` did not allow for that. Every app generated since their release was affected, and so is an existing app that updates them.
