---
"@podosoft/podokit": patch
"@podosoft/podokit-api-client": patch
---

Require Better Auth 1.7.32 or newer in the API client and generated auth module, with matching API key, passkey, and OAuth provider integrations. The update no longer gives a request with an API key a session cookie that outlives the key, keeps a key's remaining quota when the rate limit rejects a request, and keeps the sessions of keys without an expiry for their full time.
