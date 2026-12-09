---
"@podosoft/podokit": patch
---

Closing public sign-up in the admin site settings applies at once on the API replica that saved it, and other replicas are told through the events provider: the site settings write now reloads the auth settings snapshot the sign-up gate reads, instead of leaving sign-up open for up to its three-second cache. `PUT /account/settings` refuses a name that is not a feature or application flag with 400 `VALIDATION_ERROR` (`Unknown setting: <name>`, with `details.unknown`) and writes nothing, instead of answering 200 and dropping it.
