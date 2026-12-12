---
"@podosoft/podokit": patch
---

A request a schema refuses now answers `400 VALIDATION_ERROR` with the field and the rule it broke, such as `Invalid body field "name": Expected string length less or equal to 32`. In production the message used to be the whole request body as sent, with no field, so a client could not tell what to change and saw its own values (a password included) come back. A schema's own `error` text still wins. Run `podo update` to receive the change.
