---
"@podosoft/podokit": patch
"@podosoft/podokit-api-client": patch
---

Require Better Auth 1.7.30 or newer in the API client and generated auth module, with matching API key, passkey, and OAuth provider integrations. The update keeps a resent email, phone, or two-factor code valid, reports an error when a session or user could not be removed, and lets `/sign-out` and other requests without a body through on servers that pass an empty body stream.
