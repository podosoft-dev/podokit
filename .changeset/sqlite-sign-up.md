---
"@podosoft/podokit": patch
---

An app on SQLite no longer refuses a sign-up with `422 FAILED_TO_CREATE_USER` (`SQLITE_BUSY_SNAPSHOT` in the API's log) when it stores something else at the same time. Better Auth kept one transaction open over a whole sign-up, including the password hash, and any other write to the file in between made it fail. The auth module now turns Better Auth's transactions off on SQLite.

On SQLite the steps of one authentication action are therefore stored one by one: an action that fails halfway, such as a sign-up or accepting an invitation, keeps what it stored until then instead of being rolled back. Apps on PostgreSQL keep their transactions and are unchanged.

The auth module's files are managed: `podo update` brings this to an existing app.
