---
"@podosoft/podokit": minor
---

Only the signed-in person themselves can now create or remove a Telegram link or take a notification's action. `POST`/`DELETE /notify/telegram/link` and `POST /notify/actions/{token}` answer a request made with a personal API key with 403 `API_KEY_FORBIDDEN`: reason `person-only` for a `write` or `admin` key, and `read-only` for a `read` key, which is refused before the route runs as on every `POST` and `DELETE`. An administrator acting as the person through the admin plugin's impersonation gets the same 403 with reason `person-only`. A linked account and a button both decide as the person, so only that person's own session may set them up or press them. A signed-in person, and a button pressed in Telegram, work as before; reading the link status and an action's description stays open to keys.

`REQUEST_IDENTITY` has a new optional method, `credential(request)`, that says how a request signed in: `"session"`, `"api-key"`, `"impersonated"` (a session an administrator opened to act as the person), or `undefined`. The `auth` module implements it from the same session lookup as the other answers. The notifier's routes above let through `"session"` alone and refuse when an identity cannot say.

The core and the auth and notifier modules' files are managed: `podo update` brings this to an existing app.
