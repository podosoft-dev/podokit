---
"@podosoft/podokit": minor
"@podosoft/podokit-contracts": minor
"@podosoft/podokit-api-client": minor
"@podosoft/podokit-mcp": patch
---

Personal API keys now authenticate as their user, so a script or an AI tool can do what the person does in the app, within limits the server sets. A key sent as `X-API-Key: pdk_…` has one access tier: `read` allows only `GET`, `HEAD`, and `OPTIONS`; `write` allows every method except routes guarded by `requireAdmin()`; `admin` also allows those while the user is an administrator. Keys are issued with `POST /account/api-keys` from a signed-in session, which stores the tier, the app-registered scopes, and the session's active organization on the key; Better Auth's own key create and update endpoints are closed to HTTP callers. A key can never create or revoke a key, change the password or email, change two-factor or passkeys, revoke a session, delete the account, impersonate, or read session tokens (`403 API_KEY_FORBIDDEN`), and a key made in an organization stops working when the user leaves it. Apps register scopes in `API_KEY_SCOPES` and check them with `AuthService.requireScope()`; `AuthService.apiKey()` and `verifyApiKey()` return the key's identity, and audit entries name the key. The account page gets an access selector, scope checkboxes, and tier and scope columns, the web proxy forwards `X-API-Key`, and `@podosoft/podokit-contracts` exports `API_KEY_PREFIX`, the tiers, and the error codes. Keys created before this release have no tier and do not authenticate; create new ones. Run `podo update` to receive the change.
