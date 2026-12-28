# @podosoft/podokit-api-client

## 0.12.2

### Patch Changes

- [#388](https://github.com/podosoft-dev/podokit/pull/388) [`dc73cb9`](https://github.com/podosoft-dev/podokit/commit/dc73cb9e2aa63ad81b4a090ec4e55c6b2fc1213e) Thanks [@dependabot](https://github.com/apps/dependabot)! - Require Better Auth 1.7.32 or newer in the API client and generated auth module, with matching API key, passkey, and OAuth provider integrations. The update no longer gives a request with an API key a session cookie that outlives the key, keeps a key's remaining quota when the rate limit rejects a request, and keeps the sessions of keys without an expiry for their full time.

## 0.12.1

### Patch Changes

- [#331](https://github.com/podosoft-dev/podokit/pull/331) [`2ca1f2e`](https://github.com/podosoft-dev/podokit/commit/2ca1f2e3291baf11041a65fbe040de6ce785cb9e) Thanks [@dependabot](https://github.com/apps/dependabot)! - Require Better Auth 1.7.30 or newer in the API client and generated auth module, with matching API key, passkey, and OAuth provider integrations. The update keeps a resent email, phone, or two-factor code valid, reports an error when a session or user could not be removed, and lets `/sign-out` and other requests without a body through on servers that pass an empty body stream.

## 0.12.0

### Minor Changes

- [#354](https://github.com/podosoft-dev/podokit/pull/354) [`d33ba66`](https://github.com/podosoft-dev/podokit/commit/d33ba6612aa228d5e69c8449c69c5c61bd53a653) Thanks [@korone00](https://github.com/korone00)! - Personal API keys now authenticate as their user, so a script or an AI tool can do what the person does in the app, within limits the server sets. A key sent as `X-API-Key: pdk_…` has one access tier: `read` allows only `GET`, `HEAD`, and `OPTIONS`; `write` allows every method except routes guarded by `requireAdmin()`; `admin` also allows those while the user is an administrator. Keys are issued with `POST /account/api-keys` from a signed-in session, which stores the tier, the app-registered scopes, and the session's active organization on the key; Better Auth's own key create and update endpoints are closed to HTTP callers. A key can never create or revoke a key, change the password or email, change two-factor or passkeys, revoke a session, delete the account, impersonate, or read session tokens (`403 API_KEY_FORBIDDEN`), and a key made in an organization stops working when the user leaves it. Apps register scopes in `API_KEY_SCOPES` and check them with `AuthService.requireScope()`; `AuthService.apiKey()` and `verifyApiKey()` return the key's identity, and audit entries name the key. The account page gets an access selector, scope checkboxes, and tier and scope columns, the web proxy forwards `X-API-Key`, and `@podosoft/podokit-contracts` exports `API_KEY_PREFIX`, the tiers, and the error codes. Keys created before this release have no tier and do not authenticate; create new ones. Run `podo update` to receive the change.

### Patch Changes

- Updated dependencies [[`d33ba66`](https://github.com/podosoft-dev/podokit/commit/d33ba6612aa228d5e69c8449c69c5c61bd53a653)]:
  - @podosoft/podokit-contracts@0.8.0

## 0.11.0

### Minor Changes

- [#350](https://github.com/podosoft-dev/podokit/pull/350) [`d604a19`](https://github.com/podosoft-dev/podokit/commit/d604a1983a8df00f1a7bc7368713bfb534021f38) Thanks [@korone00](https://github.com/korone00)! - Give each person a preferred language and send notifications in it. The auth module adds a nullable `locale` column to the user (Better Auth field, applied by `migrate:all`) and `GET`/`PUT /account/locale` (`{ "locale": "ko" }`, or `null` to follow the site default; the API checks the language tag). The account page gains a *Language* choice (*Site default* or each enabled locale, `account-language.svelte`), and the header language switch saves the choice while signed in. Signed-in pages now resolve the language as preference, then the `locale` cookie, then the site default, then the app default, and the server moves the cookie to the preference, so the first page after any sign-in renders in the person's language without a reload; `<html lang>` follows client-side language changes. `notify()` accepts `localized: { [locale]: { title, message, urlTitle? } }` and per-action `labels: { [locale]: label }`, plain JSON that survives the `notifier.notify` queue; each target is written in one language, from its new *Language* setting (`settings.locale`) or, on *Automatic*, the preferred language of the account a private Telegram chat is linked to or an email target is addressed to, then the site language. Requests without `localized` are sent as before. The notifier's own words (Telegram's *on the web* buttons, *Open*, *Decided: … by …*, the bot's replies, the target test message, which now carries an *Open settings* link) come in English and Korean in the same language, and the action page shows the action in the page's language (`?locale=` on `/notify/actions/{token}`; the new `notify_actions.localized` column). The confirmation page at `routes/(app)/notify/a/[token]/+page.svelte` is yours once generated, so `podo update` does not change it: add `?locale=${i18n.locale}` to its `/notify/actions/${token}` requests to show the page's language (without it the API uses the viewer's preferred language, then the site's). The api-client types the `locale` user field. Run `migrate:all` after updating.

## 0.10.5

### Patch Changes

- [#318](https://github.com/podosoft-dev/podokit/pull/318) [`b5d587b`](https://github.com/podosoft-dev/podokit/commit/b5d587ba2722c744ca7a31b9517a8cca387de3e8) Thanks [@dependabot](https://github.com/apps/dependabot)! - Require Better Auth 1.7.26 or newer in the API client and generated auth module, with matching API key, passkey, and OAuth provider integrations. The update rejects expired two-factor challenges before sending an OTP and includes OAuth signing-key fixes.

## 0.10.4

### Patch Changes

- [#316](https://github.com/podosoft-dev/podokit/pull/316) [`90f436b`](https://github.com/podosoft-dev/podokit/commit/90f436b77e2be27e65b9af5d65ada1fe33ecfc24) Thanks [@dependabot](https://github.com/apps/dependabot)! - Require Better Auth 1.7.22 or newer in the API client and generated auth module, with matching API key, passkey, and OAuth provider integrations. The update includes fixes for session cookie expiration on revocation and expired sessions in the request context.

## 0.10.3

### Patch Changes

- [#314](https://github.com/podosoft-dev/podokit/pull/314) [`4c7c0b9`](https://github.com/podosoft-dev/podokit/commit/4c7c0b9297f9c09db9a94b4f85d7060e847af2be) Thanks [@dependabot](https://github.com/apps/dependabot)! - Require Better Auth 1.7.17 with matching API key, passkey, and OAuth provider plugins. New API workspaces require Elysia 1.4.31, and file-upload download URLs decode their key once before ownership checks, preserving URL-encoded upload keys while rejecting malformed and double-encoded values. Resumable upload routes convert numeric part numbers in the handler so Bun's native router does not need to mutate its path parameters.

## 0.10.2

### Patch Changes

- [#310](https://github.com/podosoft-dev/podokit/pull/310) [`98528e5`](https://github.com/podosoft-dev/podokit/commit/98528e5a7069fab80cf3b5b73dbea3d902659e68) Thanks [@dependabot](https://github.com/apps/dependabot)! - New authentication modules and the API client now require Better Auth 1.7.14 with matching API key, passkey, and OAuth provider plugins. The release accepts imported two-factor TOTP secrets stored as `base32:<secret>`, and type declarations no longer list type-only exports as values. No configuration change is needed.

## 0.10.1

### Patch Changes

- [#301](https://github.com/podosoft-dev/podokit/pull/301) [`524330b`](https://github.com/podosoft-dev/podokit/commit/524330bd6d5e274056ac088c69ef592dc4e1f525) Thanks [@dependabot](https://github.com/apps/dependabot)! - New authentication modules and the API client now require Better Auth 1.7.12 with matching API key, passkey, and OAuth provider plugins. The release verifies JWTs with the stored key's algorithm, applies the full callback checks to OAuth Proxy callbacks, and rejects ID token sign-in for providers without a client ID. Generated applications only enable social providers that have a client ID, so no configuration change is needed.

## 0.10.0

### Minor Changes

- [#282](https://github.com/podosoft-dev/podokit/pull/282) [`eb72ccb`](https://github.com/podosoft-dev/podokit/commit/eb72ccb3d827707e781024c66c5263889bfcfa82) Thanks [@korone00](https://github.com/korone00)! - Add organization teams. The authentication module mounts Better Auth's organization teams (organizations start without a team, and the last team can be removed), and a new `teams` setting, off by default and seeded by a migration, gates their endpoints: while it or `organization` is off, they answer 404. The admin Settings page has a **Teams** switch, and the admin organizations page has a **Teams** dialog that lists, creates, renames, and deletes teams and adds or removes members chosen from the organization's members. `Capabilities` gains `teams`, the API client types the team methods, and `GET /account/team-members` lists a team's members for any member of its organization, since Better Auth's own listing answers only members of the team. Organization managers can manage teams. Existing applications get the `team` and `teamMember` tables from `migrate:all`; the owned organizations and settings pages show the new controls once they are regenerated or edited to render them.

### Patch Changes

- Updated dependencies [[`eb72ccb`](https://github.com/podosoft-dev/podokit/commit/eb72ccb3d827707e781024c66c5263889bfcfa82)]:
  - @podosoft/podokit-contracts@0.7.0

## 0.9.2

### Patch Changes

- [#280](https://github.com/podosoft-dev/podokit/pull/280) [`8d06b70`](https://github.com/podosoft-dev/podokit/commit/8d06b703e90b3a738dbd3cc30bfd2e6fbfd9115f) Thanks [@korone00](https://github.com/korone00)! - Update Better Auth and its API key, passkey, and OAuth provider plugins to 1.7.10 in the authentication module and the API client, and Zod to 4.6.7 in the MCP server. The Better Auth releases fix failed password resets consuming reset links, sessions left inconsistent when secondary storage fails during sign-up or passkey registration, missing multi-session device sessions after cache eviction, and several OAuth provider token, PKCE, and DPoP errors. New applications get the new versions; existing applications can raise the same ranges and regenerate their lockfile.

## 0.9.1

### Patch Changes

- Updated dependencies [[`9b5322b`](https://github.com/podosoft-dev/podokit/commit/9b5322bc5e4f2cea726dd62929cce0470eb3b14d), [`9b5322b`](https://github.com/podosoft-dev/podokit/commit/9b5322bc5e4f2cea726dd62929cce0470eb3b14d)]:
  - @podosoft/podokit-contracts@0.6.0

## 0.9.0

### Minor Changes

- [#222](https://github.com/podosoft-dev/podokit/pull/222) [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791) Thanks [@korone00](https://github.com/korone00)! - Send binary and stream request bodies. `post`, `put`, and `patch` send a `Blob`, `ArrayBuffer`, typed array, or `ReadableStream` as the raw body (streams with `duplex: "half"`), with the content type from the new `contentType` option, the Blob's type, or `application/octet-stream`. Every call accepts `{ contentType, headers, signal }`; JSON and `FormData` bodies are unchanged. `ApiError.retryAfterSeconds` exposes the `Retry-After` delay of a failed response.

### Patch Changes

- [#222](https://github.com/podosoft-dev/podokit/pull/222) [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791) Thanks [@korone00](https://github.com/korone00)! - Report an error response whose body is not JSON, such as a gateway's 502 page or a plain-text 413, as an `ApiError` with code `HTTP_ERROR`, its status, and `retryAfterSeconds`, instead of throwing a `SyntaxError` while parsing it.

## 0.8.5

### Patch Changes

- Updated dependencies [[`526c506`](https://github.com/podosoft-dev/podokit/commit/526c50657fc0f64f7b84ccf553f94b141904e2c6)]:
  - @podosoft/podokit-contracts@0.5.0

## 0.8.4

### Patch Changes

- [#198](https://github.com/podosoft-dev/podokit/pull/198) [`d7b3905`](https://github.com/podosoft-dev/podokit/commit/d7b39055dc66af0e070630a4533aa0588aaed37e) Thanks [@dependabot](https://github.com/apps/dependabot)! - Require Better Auth 1.7.7 and matching API key, passkey, and OAuth provider integrations in the API client and generated authentication module. Document coordinated upgrades and reissuing pending Magic Links after the security update.

  Clean up obsolete account issuer constraints before applying the current PostgreSQL or SQLite authentication schema. Preserve account data, reject identity collisions, and support repeated migrations.

## 0.8.3

### Patch Changes

- [#193](https://github.com/podosoft-dev/podokit/pull/193) [`885c957`](https://github.com/podosoft-dev/podokit/commit/885c957ff330d507ef3084b71cce374742d68d7f) Thanks [@dependabot](https://github.com/apps/dependabot)! - Update Better Auth, API key, and passkey dependencies to 1.7.4.

## 0.8.2

### Patch Changes

- [#188](https://github.com/podosoft-dev/podokit/pull/188) [`1ef595a`](https://github.com/podosoft-dev/podokit/commit/1ef595a90b4bb0164e5307befd73529e869b8377) Thanks [@korone00](https://github.com/korone00)! - Update Better Auth packages to 1.7.2 as one compatible version set.

## 0.8.1

### Patch Changes

- [#169](https://github.com/podosoft-dev/podokit/pull/169) [`eb0c707`](https://github.com/podosoft-dev/podokit/commit/eb0c707d484c6458e8c8c99866e9973875649654) Thanks [@dependabot](https://github.com/apps/dependabot)! - Align generated authentication dependencies with Better Auth 1.7.1 and use local account row IDs when unlinking providers.

- [#163](https://github.com/podosoft-dev/podokit/pull/163) [`c225b20`](https://github.com/podosoft-dev/podokit/commit/c225b206508e486f37dbbc12fb67195bd978c02e) Thanks [@korone00](https://github.com/korone00)! - Refresh the Better Auth client dependency floor and the PostgreSQL verification toolchain while preserving the packages' existing public compatibility ranges.

- [#167](https://github.com/podosoft-dev/podokit/pull/167) [`196278a`](https://github.com/podosoft-dev/podokit/commit/196278aa7aa29d17d549d653e95e27b8e9df7958) Thanks [@dependabot](https://github.com/apps/dependabot)! - Raise the API key client dependency floor to Better Auth 1.7.1.

- [#168](https://github.com/podosoft-dev/podokit/pull/168) [`8f2a9d4`](https://github.com/podosoft-dev/podokit/commit/8f2a9d476de9bc24e8016b106dfe7973c86faf37) Thanks [@dependabot](https://github.com/apps/dependabot)! - Raise the passkey client dependency floor to Better Auth 1.7.1.

## 0.8.0

### Minor Changes

- [#119](https://github.com/podosoft-dev/podokit/pull/119) [`cd7e13b`](https://github.com/podosoft-dev/podokit/commit/cd7e13b7a93b4fea7588ffed87c82ac5be8073ee) Thanks [@korone00](https://github.com/korone00)! - Add self-service profile-image upload, replacement, removal, shared validation limits, multipart API client support, and a reusable signed-in account menu for generated landing pages.

### Patch Changes

- Updated dependencies [[`cd7e13b`](https://github.com/podosoft-dev/podokit/commit/cd7e13b7a93b4fea7588ffed87c82ac5be8073ee)]:
  - @podosoft/podokit-contracts@0.4.0

## 0.7.0

### Minor Changes

- [#114](https://github.com/podosoft-dev/podokit/pull/114) [`b05637f`](https://github.com/podosoft-dev/podokit/commit/b05637f68518080cf88bca87a79a8b9aae1aee25) Thanks [@korone00](https://github.com/korone00)! - Add a live automatic-logout policy with validated idle durations, sliding Better Auth session expiration, existing-session updates, cross-tab browser inactivity handling, and localized admin controls.

### Patch Changes

- Updated dependencies [[`b05637f`](https://github.com/podosoft-dev/podokit/commit/b05637f68518080cf88bca87a79a8b9aae1aee25)]:
  - @podosoft/podokit-contracts@0.3.0

## 0.6.1

### Patch Changes

- [#99](https://github.com/podosoft-dev/podokit/pull/99) [`b048480`](https://github.com/podosoft-dev/podokit/commit/b048480b8a35f1e26ad8c1c354822e1ea3477d22) Thanks [@korone00](https://github.com/korone00)! - Enforce closed public registration for every new-user flow, including social OAuth callbacks, return a stable policy error code, preserve safe authentication return paths, persist exact OAuth callbacks for stable HTTPS development origins, and allow callback-only repair without replacing stored provider credentials.

- Updated dependencies [[`b048480`](https://github.com/podosoft-dev/podokit/commit/b048480b8a35f1e26ad8c1c354822e1ea3477d22)]:
  - @podosoft/podokit-contracts@0.2.1

## 0.6.0

### Minor Changes

- [#90](https://github.com/podosoft-dev/podokit/pull/90) [`b6267eb`](https://github.com/podosoft-dev/podokit/commit/b6267ebc568c01fdf35452c17a00a8d068cdcb36) Thanks [@korone00](https://github.com/korone00)! - Add provider-independent sign-up approval, admin approval controls, social-login buttons, and redacted OAuth/SMTP configuration automation.

### Patch Changes

- Updated dependencies [[`b6267eb`](https://github.com/podosoft-dev/podokit/commit/b6267ebc568c01fdf35452c17a00a8d068cdcb36)]:
  - @podosoft/podokit-contracts@0.2.0
