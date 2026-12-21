# @podosoft/podokit-mcp

## 1.0.8

### Patch Changes

- [#380](https://github.com/podosoft-dev/podokit/pull/380) [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9) Thanks [@korone00](https://github.com/korone00)! - `podo add` no longer replaces a managed file that you edited. `podo add admin-dashboard` brings its own version of five files that every project already has, among them `apps/web/src/hooks.server.ts`, and wrote them over your edits without a word. It now treats them as `podo update` does: the edit is merged into the module's version and the file is named. When both change the same lines, `podo add` writes nothing at all, names the files, and says what you can do: `podo restore` and make the edit again, or `podo eject` and keep yours. A package version that you changed stays too, for example `pg` with `podo add auth`, where the module asks for the one of the template.
  
  `podo add` also decides about every file before it writes the first one. It used to stop in the middle when it met a file of your own or a missing marker comment, and left part of a module behind, for example 14 files without their wiring.
  
  `podo remove admin-dashboard` gives those five files back as they were without the module, with your edits merged in. It deleted them, edited or not, and the project no longer had its request hook. It removes nothing when an edit does not merge.
  
  `podo provider set` says in its preview what `--apply` would refuse, and no longer writes over an edited `apps/api/src/config/providers.ts` that you had ejected. Run `podo restore` on that file first.
  
  For a project without edits `podo add` writes the same files as before. The `add_module` tool of the MCP server follows the same rules and reports merged files.

- [#380](https://github.com/podosoft-dev/podokit/pull/380) [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9) Thanks [@korone00](https://github.com/korone00)! - `podo add`, `podo remove`, `podo provider set --apply`, `podo eject`, `podo restore`, and `podo update --apply` now make all of their changes or none. A `podo add` that was killed, or that met a folder it could not write, left a part of the module behind, and running it again stopped at those files as if they were your own. Now a command that fails takes back what it had written and says what stopped it. One that was killed is simply run again: it takes its earlier changes back first and ends as if it had never been cut off. Files you changed in between stay as they are and are named. Until then `podo status` and the other commands that only read tell you about it, and so do the tools of the MCP server that do the same. The `add_module` tool returns what it took back, and which files stay as they are.
  
  What a killed command has to take back is in `.podokit/unfinished.log`, which Git ignores. When Git has put another state of the project in place since, the next command takes nothing back from it. It says so, and when files are still as the killed command left them it stops once, names them, and says how to go on.
  
  Two of these commands at the same time no longer write over each other: the second one waits for the first.
  
  `podo provider set` leaves the permissions of `apps/api/src/config/providers.ts` as they are. It made the file readable for its owner only.

- [#380](https://github.com/podosoft-dev/podokit/pull/380) [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9) Thanks [@korone00](https://github.com/korone00)! - `podo update --apply` no longer overwrites your edits, and no longer deletes your own files, after `podo provider set --apply` or `podo remove`. Those two commands recorded every file of the project in `.podokit/files.lock` as it was on disk. From then on an edited managed file counted as PodoKit's output, and so did every file that you had added, such as `apps/api/src/orders/orders.ts`. The next update replaced the first and deleted the second, and reported both as a clean update. An owned page that you had deleted came back.
  
  `podo provider set`, `podo add` and `podo remove` now change the record of the files that they write themselves and leave every other one. The lock has a new version number, `"schemaVersion": 5`. In an older lock they mark the files that they write, so the next update knows those as PodoKit's.
  
  A project whose lock is older may carry such records already. `podo update` checks it once, against the templates of the version the project is on: a file that differs from them is merged or kept, one that they do not have is left alone, and both are listed. It replaces every record by what that version generated, so a file that you change back later is not taken for PodoKit's either. It installs that version for this with npm, or with Bun where there is no npm, so the first update of every project needs the registry or `--from <templates>`; without either, `--apply` stops before it writes anything.
  
  `podo remove` keeps an owned page of the module that you edited, where it could delete it. With an older lock it removes nothing when it cannot tell whether you edited a file, one that you ejected included, and asks for `podo update --apply` first.
  
  The `preview_update` tool of the MCP server now gives the same report as `podo update` without `--apply`: it lists the edits that an older lock hides, and resolves the merges.
- Updated dependencies [[`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9), [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9)]:
  - @podosoft/podokit@1.17.0

## 1.0.7

### Patch Changes

- [#354](https://github.com/podosoft-dev/podokit/pull/354) [`d33ba66`](https://github.com/podosoft-dev/podokit/commit/d33ba6612aa228d5e69c8449c69c5c61bd53a653) Thanks [@korone00](https://github.com/korone00)! - Personal API keys now authenticate as their user, so a script or an AI tool can do what the person does in the app, within limits the server sets. A key sent as `X-API-Key: pdk_…` has one access tier: `read` allows only `GET`, `HEAD`, and `OPTIONS`; `write` allows every method except routes guarded by `requireAdmin()`; `admin` also allows those while the user is an administrator. Keys are issued with `POST /account/api-keys` from a signed-in session, which stores the tier, the app-registered scopes, and the session's active organization on the key; Better Auth's own key create and update endpoints are closed to HTTP callers. A key can never create or revoke a key, change the password or email, change two-factor or passkeys, revoke a session, delete the account, impersonate, or read session tokens (`403 API_KEY_FORBIDDEN`), and a key made in an organization stops working when the user leaves it. Apps register scopes in `API_KEY_SCOPES` and check them with `AuthService.requireScope()`; `AuthService.apiKey()` and `verifyApiKey()` return the key's identity, and audit entries name the key. The account page gets an access selector, scope checkboxes, and tier and scope columns, the web proxy forwards `X-API-Key`, and `@podosoft/podokit-contracts` exports `API_KEY_PREFIX`, the tiers, and the error codes. Keys created before this release have no tier and do not authenticate; create new ones. Run `podo update` to receive the change.
- Updated dependencies [[`d33ba66`](https://github.com/podosoft-dev/podokit/commit/d33ba6612aa228d5e69c8449c69c5c61bd53a653), [`d33ba66`](https://github.com/podosoft-dev/podokit/commit/d33ba6612aa228d5e69c8449c69c5c61bd53a653), [`d33ba66`](https://github.com/podosoft-dev/podokit/commit/d33ba6612aa228d5e69c8449c69c5c61bd53a653), [`d33ba66`](https://github.com/podosoft-dev/podokit/commit/d33ba6612aa228d5e69c8449c69c5c61bd53a653), [`d33ba66`](https://github.com/podosoft-dev/podokit/commit/d33ba6612aa228d5e69c8449c69c5c61bd53a653)]:
  - @podosoft/podokit@1.12.0

## 1.0.6

### Patch Changes

- [#290](https://github.com/podosoft-dev/podokit/pull/290) [`9e2ec14`](https://github.com/podosoft-dev/podokit/commit/9e2ec1464311fd4cba67d38115d17e37ab0bddcb) Thanks [@korone00](https://github.com/korone00)! - Pin generated applications to Bun 1.4.4 for its security fixes. Bun 1.4.3 and earlier build a Brotli decoder without the fix for CVE-2026-111497, an out-of-bounds write that the Node.js October 2026 security release rates as possible remote code execution. A Bun server reaches that decoder from `fetch()` on any `Content-Encoding: br` response, from `node:zlib`, and from `DecompressionStream`. Bun 1.4.4 updates Brotli to 1.2.1 and also ships fixes for TLS, WebSocket, the database clients, and the package manager. `packageManager`, `engines`, every `oven/bun` image, and the generated CI now use 1.4.4, and `podo update` records the new version in the manifest. The repository workflows move to Node 22.23.4, which carries the same Node.js release.
- Updated dependencies [[`9e2ec14`](https://github.com/podosoft-dev/podokit/commit/9e2ec1464311fd4cba67d38115d17e37ab0bddcb), [`9e2ec14`](https://github.com/podosoft-dev/podokit/commit/9e2ec1464311fd4cba67d38115d17e37ab0bddcb)]:
  - @podosoft/podokit@1.7.2

## 1.0.5

### Patch Changes

- [#280](https://github.com/podosoft-dev/podokit/pull/280) [`8d06b70`](https://github.com/podosoft-dev/podokit/commit/8d06b703e90b3a738dbd3cc30bfd2e6fbfd9115f) Thanks [@korone00](https://github.com/korone00)! - Update Better Auth and its API key, passkey, and OAuth provider plugins to 1.7.10 in the authentication module and the API client, and Zod to 4.6.7 in the MCP server. The Better Auth releases fix failed password resets consuming reset links, sessions left inconsistent when secondary storage fails during sign-up or passkey registration, missing multi-session device sessions after cache eviction, and several OAuth provider token, PKCE, and DPoP errors. New applications get the new versions; existing applications can raise the same ranges and regenerate their lockfile.

- [#278](https://github.com/podosoft-dev/podokit/pull/278) [`e6143e4`](https://github.com/podosoft-dev/podokit/commit/e6143e436214bcd719194fea65e34ad6706243b2) Thanks [@korone00](https://github.com/korone00)! - Pin generated applications to Bun 1.4.3 so the containerized Vite dev server no longer stalls when a request arrives while it starts. Before it listens, Vite binds and closes a bare probe server on each wildcard address; on Bun 1.4.0 a request that reached the web container during a probe left a paused socket whose end was never seen, so `server.close()` never called back, the log stopped after `(ssr) connected.`, and the dev gateway answered 502 until the container restarted. Bun 1.4.1 fixed it. `packageManager`, `engines`, every `oven/bun` image, and the generated CI now use 1.4.3, and `podo update` records the new version in the manifest.
- Updated dependencies [[`8d06b70`](https://github.com/podosoft-dev/podokit/commit/8d06b703e90b3a738dbd3cc30bfd2e6fbfd9115f), [`e6143e4`](https://github.com/podosoft-dev/podokit/commit/e6143e436214bcd719194fea65e34ad6706243b2), [`e6143e4`](https://github.com/podosoft-dev/podokit/commit/e6143e436214bcd719194fea65e34ad6706243b2)]:
  - @podosoft/podokit@1.6.7

## 1.0.4

### Patch Changes

- [#222](https://github.com/podosoft-dev/podokit/pull/222) [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791) Thanks [@korone00](https://github.com/korone00)! - `add_module` lists the direct API paths it merged into `.podokit/dev.json` and the deployment profiles, and `preview_update` lists the direct API paths an update would add, including skipped ones with their reason.
- Updated dependencies [[`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791), [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791)]:
  - @podosoft/podokit@1.4.0

## 1.0.3

### Patch Changes

- [#199](https://github.com/podosoft-dev/podokit/pull/199) [`f28999b`](https://github.com/podosoft-dev/podokit/commit/f28999b4710013bafd6d46236e5fb3ce09bbcef6) Thanks [@dependabot](https://github.com/apps/dependabot)! - Update the MCP SDK to 1.32.0 and verify that tools without parameters accept calls with omitted arguments through the stdio transport.
- Updated dependencies [[`d7b3905`](https://github.com/podosoft-dev/podokit/commit/d7b39055dc66af0e070630a4533aa0588aaed37e), [`72eca65`](https://github.com/podosoft-dev/podokit/commit/72eca657c8c0a10eb5667f929e571112d1295da7), [`72eca65`](https://github.com/podosoft-dev/podokit/commit/72eca657c8c0a10eb5667f929e571112d1295da7)]:
  - @podosoft/podokit@1.1.3

## 1.0.2

### Patch Changes

- [#195](https://github.com/podosoft-dev/podokit/pull/195) [`5cf6083`](https://github.com/podosoft-dev/podokit/commit/5cf60832677097719c17d8f4978a2b37174bb323) Thanks [@dependabot](https://github.com/apps/dependabot)! - Update the MCP server's Zod dependency to 4.6.5.

- [#196](https://github.com/podosoft-dev/podokit/pull/196) [`50fe0a9`](https://github.com/podosoft-dev/podokit/commit/50fe0a9711c6ec3f7694ad0ec779b6e209eb9f92) Thanks [@dependabot](https://github.com/apps/dependabot)! - Use available Silo images for generated development and deployment storage, and update the MCP SDK to 1.30.1.
- Updated dependencies [[`50fe0a9`](https://github.com/podosoft-dev/podokit/commit/50fe0a9711c6ec3f7694ad0ec779b6e209eb9f92)]:
  - @podosoft/podokit@1.1.1

## 1.0.1

### Patch Changes

- [#190](https://github.com/podosoft-dev/podokit/pull/190) [`c5415f6`](https://github.com/podosoft-dev/podokit/commit/c5415f6436ffa54f22557c4306b534ebbd8501e1) Thanks [@korone00](https://github.com/korone00)! - Update Zod to 4.5.4.
- Updated dependencies [[`669c020`](https://github.com/podosoft-dev/podokit/commit/669c020aa84a2a6d8752b40cd5ccf4a461af5dfe), [`47e2f83`](https://github.com/podosoft-dev/podokit/commit/47e2f830bb327f3b2bb1197c93a5683ecc9df6ba), [`77abca6`](https://github.com/podosoft-dev/podokit/commit/77abca69c99ff284a600e139e9664590483e3e75), [`32ee57f`](https://github.com/podosoft-dev/podokit/commit/32ee57f365f32a428f8cedcbd9b101ac11fc06ff)]:
  - @podosoft/podokit@1.1.0

## 1.0.0

### Major Changes

- [#171](https://github.com/podosoft-dev/podokit/pull/171) [`46352bc`](https://github.com/podosoft-dev/podokit/commit/46352bc6187dcc1aabff86789c214ccf7efad36a) Thanks [@korone00](https://github.com/korone00)! - Generate Bun 1.4.0 applications with an Elysia request path, native Bun SQL,
  Redis, and S3 integrations, Alpine production images, merged OpenAPI documents,
  and executable endpoint-contract verification.

  Replace the former runtime-selection and conversion surface with a Bun-only v1
  project model. Existing PodoKit 0.x applications must remain on the final 0.x
  CLI instead of being converted in place.

  Port the Blog and Analytics external modules to the Elysia service registry and
  Bun SQL while preserving their documented HTTP behavior and UI features.

### Patch Changes

- Updated dependencies [[`eb0c707`](https://github.com/podosoft-dev/podokit/commit/eb0c707d484c6458e8c8c99866e9973875649654), [`d4a7ca4`](https://github.com/podosoft-dev/podokit/commit/d4a7ca4e432a6b410e98b1eeb8456fe6d3ef13ac), [`d010fd9`](https://github.com/podosoft-dev/podokit/commit/d010fd9466617d4219a0573eefa90031066df3fb), [`c225b20`](https://github.com/podosoft-dev/podokit/commit/c225b206508e486f37dbbc12fb67195bd978c02e), [`1070954`](https://github.com/podosoft-dev/podokit/commit/10709541c3f8b257db97fbcd6c4153abfd659a58), [`b5c6b55`](https://github.com/podosoft-dev/podokit/commit/b5c6b55365de5d4ab2b187cb8362908bc4462257), [`46352bc`](https://github.com/podosoft-dev/podokit/commit/46352bc6187dcc1aabff86789c214ccf7efad36a)]:
  - @podosoft/podokit@1.0.0

## 0.3.1

### Patch Changes

- [#147](https://github.com/podosoft-dev/podokit/pull/147) [`d6a509e`](https://github.com/podosoft-dev/podokit/commit/d6a509e05bddd98827342918e479254623bb7569) Thanks [@dependabot](https://github.com/apps/dependabot)! - Update the Model Context Protocol SDK to 1.30.0 for stricter content-type
  validation, corrected SSE keep-alive handling, and current Zod compatibility.
- Updated dependencies [[`1be595c`](https://github.com/podosoft-dev/podokit/commit/1be595c6af3d7e9ab13e8a38ccea1b95441e8f96)]:
  - @podosoft/podokit@0.17.2

## 0.3.0

### Minor Changes

- [#141](https://github.com/podosoft-dev/podokit/pull/141) [`ecdd80a`](https://github.com/podosoft-dev/podokit/commit/ecdd80a4bd3bb63c18374a49cb5e0327c455ec4f) Thanks [@korone00](https://github.com/korone00)! - Add `podo deploy sync` and a release workflow for generated projects.

  `podo deploy sync` copies a project's build output into the containers a Compose
  deployment is already running and restarts them, so iterating against a deployment
  does not need a full image round trip. It is deliberately not a release: the image
  tag is unchanged, a marker records the drift, `podo deploy status` reports it as
  `syncDrift`, and the next apply discards it. It refuses when runtime dependencies
  have changed, when a release holds the lock, or when a restarted container does not
  become healthy, and it never runs migrations. A profile can name build outputs to
  leave alone with `sync.exclude`.

  Generated projects now ship `.github/workflows/release.yml`, which builds and pushes
  both images on a `vX.Y.Z` tag. Its runner is a variable rather than a constant,
  because GitHub-hosted minutes are free only for public repositories and image builds
  are the most expensive job most projects run.

- [#139](https://github.com/podosoft-dev/podokit/pull/139) [`6561d7d`](https://github.com/podosoft-dev/podokit/commit/6561d7d561d78f7eb7b908694669b61870e97770) Thanks [@korone00](https://github.com/korone00)! - Add a `docker-compose` deployment driver alongside `kubernetes-helm`, and fix the
  production images.

  `podo deploy` now operates a Compose project on one Docker host — local or over
  `ssh://` — with the same contract the Kubernetes driver has: a fingerprinted target,
  image tags resolved to digests, a confirmation hash that apply must echo back, a
  release-scoped lock, an exact-image migration before rollout, public verification, and
  rollback. A profile declares its own `driver`, so every command after `init` reads it
  from the profile, and the MCP tools follow it too.

  The production Dockerfiles were only buildable for the template's own three
  workspaces. They now collect every workspace manifest, carry the whole install output
  into the build, compile local `packages/*` before the app that imports them, install
  the npm major that wrote the lockfile, prune the runtime tree, declare a healthcheck,
  and keep `.env` out of the build context.

  Generated projects now ship an upgrade-capable web entry point. A SvelteKit route
  cannot answer a WebSocket upgrade, so an API gateway was unreachable once deployed;
  `apps/web/server.js` keeps adapter-node in charge and relays the exact paths named in
  `WS_PROXY_PATHS`, matched whole. Nothing is forwarded by default.

  The example `infra/k3s` manifests no longer contradict the deployment tooling: they
  carry probes, an `ingressClassName`, a TLS block, placeholder tags instead of
  `latest`, and a README saying `podo deploy` renders the manifests it actually applies.

### Patch Changes

- Updated dependencies [[`ecdd80a`](https://github.com/podosoft-dev/podokit/commit/ecdd80a4bd3bb63c18374a49cb5e0327c455ec4f), [`6561d7d`](https://github.com/podosoft-dev/podokit/commit/6561d7d561d78f7eb7b908694669b61870e97770), [`aa06b1d`](https://github.com/podosoft-dev/podokit/commit/aa06b1dd5b6ecfde8371041c5253ff14328e211a)]:
  - @podosoft/podokit@0.17.0

## 0.2.0

### Minor Changes

- [#129](https://github.com/podosoft-dev/podokit/pull/129) [`7698c8a`](https://github.com/podosoft-dev/podokit/commit/7698c8a803908b9cf7efd093e0d8bf78e0d6db9a) Thanks [@korone00](https://github.com/korone00)! - Add guarded Kubernetes deployment profiles, deterministic Helm render and plan
  operations, exact-image migrations, confirmation-hash apply and rollback,
  deployment status and verification, plus read-only MCP inspection tools and a
  generated deployment skill.

  Add authenticated Redis connection settings, multi-replica Redis SSE delivery,
  extensible readiness checks, shared distributed rate limiting with a single
  managed application identity extension point, explicit adoption of existing
  Redis and rate-limit implementations, and production k3s ingress and readiness
  corrections. Development commands now activate Compose profiles required by the
  installed module graph.

### Patch Changes

- Updated dependencies [[`7698c8a`](https://github.com/podosoft-dev/podokit/commit/7698c8a803908b9cf7efd093e0d8bf78e0d6db9a), [`7698c8a`](https://github.com/podosoft-dev/podokit/commit/7698c8a803908b9cf7efd093e0d8bf78e0d6db9a)]:
  - @podosoft/podokit@0.16.0

## 0.1.9

### Patch Changes

- Updated dependencies [[`f174097`](https://github.com/podosoft-dev/podokit/commit/f1740974d833bdf00ef6e9dba37daf834c77fd8f)]:
  - @podosoft/podokit@0.15.0

## 0.1.8

### Patch Changes

- [#123](https://github.com/podosoft-dev/podokit/pull/123) [`4525328`](https://github.com/podosoft-dev/podokit/commit/4525328016cb3af38f5520ea41e170f6fe59cef6) Thanks [@korone00](https://github.com/korone00)! - Separate the generated admin-only console into the `(admin)` route group, keep `(app)` available for protected product pages, and migrate existing admin routes safely during `podo update`.

- Updated dependencies [[`820a4c5`](https://github.com/podosoft-dev/podokit/commit/820a4c5eb7c5553f749591e4e25dfc9318d77c3f), [`4525328`](https://github.com/podosoft-dev/podokit/commit/4525328016cb3af38f5520ea41e170f6fe59cef6), [`820a4c5`](https://github.com/podosoft-dev/podokit/commit/820a4c5eb7c5553f749591e4e25dfc9318d77c3f), [`cd7e13b`](https://github.com/podosoft-dev/podokit/commit/cd7e13b7a93b4fea7588ffed87c82ac5be8073ee)]:
  - @podosoft/podokit@0.14.0

## 0.1.7

### Patch Changes

- Updated dependencies [[`2940f05`](https://github.com/podosoft-dev/podokit/commit/2940f0590e6d64b16b2dcdd49413789f5acb2143), [`b05637f`](https://github.com/podosoft-dev/podokit/commit/b05637f68518080cf88bca87a79a8b9aae1aee25)]:
  - @podosoft/podokit@0.13.0

## 0.1.6

### Patch Changes

- Updated dependencies [[`b048480`](https://github.com/podosoft-dev/podokit/commit/b048480b8a35f1e26ad8c1c354822e1ea3477d22), [`b048480`](https://github.com/podosoft-dev/podokit/commit/b048480b8a35f1e26ad8c1c354822e1ea3477d22), [`b048480`](https://github.com/podosoft-dev/podokit/commit/b048480b8a35f1e26ad8c1c354822e1ea3477d22), [`b048480`](https://github.com/podosoft-dev/podokit/commit/b048480b8a35f1e26ad8c1c354822e1ea3477d22), [`b048480`](https://github.com/podosoft-dev/podokit/commit/b048480b8a35f1e26ad8c1c354822e1ea3477d22), [`b048480`](https://github.com/podosoft-dev/podokit/commit/b048480b8a35f1e26ad8c1c354822e1ea3477d22), [`b048480`](https://github.com/podosoft-dev/podokit/commit/b048480b8a35f1e26ad8c1c354822e1ea3477d22)]:
  - @podosoft/podokit@0.12.0

## 0.1.5

### Patch Changes

- Updated dependencies [[`b6267eb`](https://github.com/podosoft-dev/podokit/commit/b6267ebc568c01fdf35452c17a00a8d068cdcb36)]:
  - @podosoft/podokit@0.11.0

## 0.1.4

### Patch Changes

- Updated dependencies [[`c9d9bdf`](https://github.com/podosoft-dev/podokit/commit/c9d9bdf19c8b6ab77fcef8e619c0ccb79458ef8d), [`c9d9bdf`](https://github.com/podosoft-dev/podokit/commit/c9d9bdf19c8b6ab77fcef8e619c0ccb79458ef8d), [`c9d9bdf`](https://github.com/podosoft-dev/podokit/commit/c9d9bdf19c8b6ab77fcef8e619c0ccb79458ef8d), [`c9d9bdf`](https://github.com/podosoft-dev/podokit/commit/c9d9bdf19c8b6ab77fcef8e619c0ccb79458ef8d), [`c9d9bdf`](https://github.com/podosoft-dev/podokit/commit/c9d9bdf19c8b6ab77fcef8e619c0ccb79458ef8d), [`c9d9bdf`](https://github.com/podosoft-dev/podokit/commit/c9d9bdf19c8b6ab77fcef8e619c0ccb79458ef8d), [`c9d9bdf`](https://github.com/podosoft-dev/podokit/commit/c9d9bdf19c8b6ab77fcef8e619c0ccb79458ef8d), [`c9d9bdf`](https://github.com/podosoft-dev/podokit/commit/c9d9bdf19c8b6ab77fcef8e619c0ccb79458ef8d)]:
  - @podosoft/podokit@0.10.0
