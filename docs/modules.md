# Modules (`podo add`)

Add composable features to an existing generated project without duplicating a
whole template. Run inside a project created by `podo create`:

```bash
cd my-app
npx @podosoft/podokit add <module>
```

Generated PodoKit v1 applications use Bun 1.4.4. Install dependencies with
`bun install`, invoke package CLIs with `bunx`, use `bun run` for root scripts,
and run API scripts as `bun run --cwd apps/api <script>`.

`podo add` (with no module) lists what's available. Modules can depend on other modules — required modules are added automatically. Each module:

- overlays its files into the project,
- merges its dependencies into the target app's `package.json`,
- appends any environment variables to `.env.example`,
- wires its Elysia plugin and startup services into `app.ts` at marker comments,
- may declare `ownedGlobs` (paths it ships as user-owned — e.g. public pages you
  restyle — merged into your project so `podo update` never touches them; see
  [updating](updating.md#project-metadata)),
- may declare `managedOverrides` for module-owned files inside a broadly owned
  area, such as a generated `.claude/skills/<module>/**` workflow or an exact
  route server loader that must keep receiving behavioral and security updates;
  presentation routes and the application root layout stay owned, and
- may declare `requiredProjectFiles` and `requiredProjectContents` when an
  overlay depends on newer generated baseline paths or source contracts; the CLI
  checks them before mutation and asks you to run
  `podo update --apply` when the project is stale,
- may declare `supportedProviders` when it works with some
  [providers](#provider-capabilities) only, such as `{ "database": ["postgres"] }`;
  `podo add` refuses it in a project that selected another one, and
  `podo provider set` refuses to switch away while it is installed, both before
  writing anything; the app itself refuses one that a
  [variable](providers.md#select-a-provider-at-startup) selects,
- may declare `apiPaths`, prefixes under `/api/` that its routes need sent
  straight to the API (see [Module direct API paths](#module-direct-api-paths)),
  and
- prints follow-up steps.

## Provider capabilities

Feature modules declare capabilities instead of concrete infrastructure. The CLI
adds the implementation selected in `.podokit/manifest.json`:

| Capability | Default | Alternative | Used by |
| --- | --- | --- | --- |
| `database` | `postgres` | `sqlite` | core queries, auth, migrations, local jobs |
| `cache` | `redis` | `memory` | rate limiting and application caches |
| `object-storage` | `s3` | `local` | file upload, profile images, content modules |
| `events` | `redis` | `memory` | SSE and job progress |
| `jobs` | `bullmq` | `local` | background work and job progress |

A simple app can use SQLite, memory cache/events, local files, and local jobs.
Configure the providers before adding features: `file-upload` then selects
`object-storage-local`, `rate-limit` selects `cache-memory`, and `job-progress`
selects `jobs-local`, `events-memory`, and `sse`. With the defaults, the same
features select S3, Redis, and BullMQ implementations. Creating a project records
these choices but does not install every optional implementation module.

Inspect or change them with `podo provider list` and `podo provider set
<capability> <provider> [--apply]`. The set command previews by default. It does
not migrate or delete provider data. Local providers require one API process;
read [Runtime providers](providers.md) before deployment or data migration.
For a complete setup sequence, use
[Getting Started](getting-started.md#small-app-with-local-providers).

## Available modules

### External package modules

PodoKit can load a module from an installed package named
`@podosoft/podokit-module-<name>`. Install the package in the generated project's
root, then add it by its short name:

```bash
bun add --dev @podosoft/podokit-module-blog
podo add blog
```

The project manifest records the package name and applied version. After
upgrading the package, `podo update` resolves it from the generated project's
`node_modules` and previews its managed-file changes. Public presentation routes
can remain app-owned while reusable API and `#lib` paths continue to update.

### Files you edited or added yourself

Some files exist before a module is added and change with it. `admin-dashboard`
replaces five managed files of the template: `apps/web/src/hooks.server.ts` and its
test, `apps/web/src/app.d.ts`, `site-runtime.svelte`, and
`tests/playwright.config.ts`. `podo add` decides about every file before it writes
the first one:

| What the module meets | What `podo add` does |
|---|---|
| A managed file you did not edit | replaces it |
| A managed file you edited | merges the edit into the module's version, as `podo update` does, and names the file so that you can check it |
| An edit on the same lines as the module's changes | adds nothing, and names the file |
| A `package.json` version or script you changed, where the module asks for the template's | keeps yours, and names it |
| A `package.json` value that you and the module set differently | adds nothing, and names both values |
| An [owned](updating.md#project-metadata) file, such as `apps/web/src/routes/+page.svelte` | keeps yours, and names it |
| A file of your own that PodoKit never generated | adds nothing, and names the file; see `--adopt` below |
| A file without the marker comment that the wiring goes to | adds nothing, and names the file and the marker |

When an edit does not merge, there are two ways on. Take it out with
`podo restore <path>`, add the module, and make the edit again in the new version. Or
keep your version with `podo eject <path>`, add the module, and copy over what
`podo diff <path>` then shows. The same holds for a module that
`podo provider set` adds; its preview stops with the same message.

A merge needs the content that PodoKit generated. In a project that an earlier
version generated or last updated, `podo add` installs that version from npm for it
when a file you edited, or one that an
[older lock](updating.md#a-lock-from-podokit-1161-or-earlier) leaves in doubt, is
among those the module writes. A module that a newer CLI added is compared with that
version. Offline, run `podo update --apply --from <dir>` first.

If an application already has the same feature and the package declares explicit
`managedGlobs`, use `--adopt` to hand only those paths back to the module. Existing
owned presentation paths are preserved:

```bash
podo add blog --adopt
```

The module's version replaces the files of your own and the owned files at those paths, and
`podo add` lists them. Commit first if you may want to look at yours again. A managed file
that you edited is no file to adopt: as without `--adopt`, the edit is merged into the
module's version, or `podo add` writes nothing and names the file.

A `podo add` that fails or is killed half way can be run again; see
[When a command is cut off](updating.md#when-a-command-is-cut-off).

### `blog` (external package)

Authenticated Markdown publishing with image attachments, paginated public posts,
flat comments, author ownership, and admin management. Posts start as private
drafts. Authors manage drafts and published posts at `/blog/mine`, use **Show post**
to control public visibility, and can edit or delete only their own posts and
comments; admins can manage all content. Hiding and showing an existing post keeps
its first publication time and public list position. It needs the `postgres`
database provider; `podo add blog` refuses a project on SQLite.

```bash
bun add --dev @podosoft/podokit-module-blog
podo add blog
bun install
bun run --cwd apps/api migrate:all
```

The module keeps `apps/api/src/blog/**`, reusable `#lib/blog/**`, and its tests
managed. Public `/blog` route wrappers and `/admin/blog` presentation files are
owned so applications can implement their own design and SEO. The additive
migration preserves an existing `blog_posts` table, adds author snapshots and
ownership, and creates comments with post-cascade deletion.

Use the managed `BlogProse` component in an application-owned article route. It
shares a safe GFM renderer with `BlogEditor`, keeping preview and published body
markup and typography consistent while the surrounding article layout stays
application-owned.

`BlogEditor` uploads PNG, JPEG, GIF, WebP, and AVIF files up to 5 MB to the
project's `object-storage` provider, `s3` or `local`, then inserts a Markdown
image at the current cursor. The resulting `/api/blog/images/:id` URL is public,
stable, and cacheable, unlike a presigned file-upload URL. SVG is excluded from
inline blog uploads.
The editor also uploads and previews one cover image for each post.

### `analytics` (external package)

Provider-neutral, privacy-aware web analytics with Google Analytics 4 as the
first provider. The module adds anonymous page and application event collection,
advanced Consent Mode v2, encrypted administrator configuration, aggregate
traffic and key-event reports, and a realtime 30-minute visitor view. It never
stores raw visitor events in the application database. It needs the `postgres`
database provider; `podo add analytics` refuses a project on SQLite.

```bash
bun add --dev @podosoft/podokit-module-analytics
podo add analytics
bun install
bun run --cwd apps/api migrate:all
```

Administrators enter a GA4 measurement ID, numeric property ID, and a
least-privilege service-account JSON credential under **Settings → Analytics**.
The credential is write-only in the browser and encrypted at rest with the key
derived from `BETTER_AUTH_SECRET`. Grant the service account Viewer access to the
GA4 property and enable the Google Analytics Data API in its Google Cloud
project. Test the connection before enabling collection. Reports are available
at `/admin/analytics`; successful report responses are cached for five minutes
and realtime responses for 60 seconds.
The settings card also provides a scrollable credential guide covering the
measurement and property identifiers, Data API activation, dedicated service
account creation, Viewer access, JSON key handling, and official Google
documentation links.

The browser runtime starts analytics and advertising consent denied. Accepting
grants only analytics storage; advertising storage, user data, and
personalization remain denied. Advanced mode means Google can still receive
cookieless pings after a visitor declines, so applications must explain that in
their privacy notice and keep the consent-settings control visible.

PodoKit does not send authenticated user IDs, names, or email addresses. It
measures public and signed-in product routes, excludes admin, auth, account,
maintenance, and error routes, and strips query strings and fragments. Customize
sensitive application paths in the owned
`apps/web/src/lib/analytics.config.ts`. Track product goals through the
provider-neutral helper:

```ts
import { trackAnalyticsEvent } from "#lib/analytics.js";

trackAnalyticsEvent("generate_lead", { method: "contact_form" });
```

Mark product-goal events as key events in the GA4 property so the aggregate
key-event metrics include them.

Disable GA4 enhanced measurement's history-based page changes because the
SvelteKit runtime sends one manual `page_view` for each navigation.

### `auth` (better-auth)

Full authentication built on [better-auth](https://better-auth.com): email/password
and sessions out of the box, plus **OAuth** and **2FA** enabled by configuration.
Adding it installs a **global Elysia request guard**, so the API is **secure by default** —
every route requires a session except `/health` and `/api/auth/*`. Opt routes out
by registering a public access policy; read the current user through `AuthService`.
Modules that must also work without `auth` read the caller through the core
`REQUEST_IDENTITY` service instead. It answers four questions about a request:
`userId(request)`, `isAdmin(request)`, `roles(request)`, and
`activeOrganizationId(request)`, and a fifth, optional one:
`credential(request)`, which says how the request signed in (`"session"` for a
person's own session, `"api-key"` for a personal API key, `"impersonated"` for a
session an administrator opened to act as the person through the admin plugin,
`undefined` for nobody). A route that only a person may use lets through
`"session"` alone, and refuses when an identity has no `credential` (one written
before it) because it cannot tell.
Without an identity provider every request is
anonymous: `undefined`, `false`, `[]`, and `undefined`. With `auth`, `roles`
returns the user's roles as an array (the admin plugin's comma-separated value is
split for you) and `activeOrganizationId` returns the session's active
organization while the user is a member of it, which it checks with one more
query. All of them share the one session lookup memoized per request, so asking
several costs a single read.
Every session that lookup finds is also reported to the core `RESOLVED_SESSIONS`
registry as `{ token, userId, expiresAt }`; a module that registers a listener
with `services.resolve(RESOLVED_SESSIONS).listen(...)` in its `configure` learns
about sessions without a lookup of its own, as the rate limiter does to count
callers per user.

`POST /api/auth/revoke-other-sessions` ("sign out other sessions") revokes every
other session of the user, however many there are. Better Auth's endpoint on its
own lists sessions through its adapter's default limit of 100 and revoked only
those; the auth module's `revokeEveryOtherSession` plugin revokes the rest in
batches after it, through Better Auth's internal adapter, so secondary-storage
entries go too. Better Auth's `GET /api/auth/list-sessions` still returns at most
100 sessions; use a paged endpoint, such as the admin dashboard's
`GET /account/sessions`, to show them all.

```bash
bunx @podosoft/podokit add auth
bun install
# create the Better Auth and application tables
bun run --cwd apps/api migrate:all
bun run dev

# sign up (sets a session cookie), then call a protected route
curl -c cookies.txt -XPOST localhost:5002/api/auth/sign-up/email \
  -H 'content-type: application/json' -d '{"email":"a@example.com","password":"password123","name":"A"}'
curl -b cookies.txt localhost:5002/account/me
```

The authentication module requires Better Auth 1.7.30 or newer and uses the version
installed by the application for migrations. Before applying the current
schema, it checks duplicate `(providerId, accountId)` identities and cleans up
obsolete 1.7.0–1.7.2 issuer constraints in PostgreSQL or SQLite. Back up existing
databases and resolve reported collisions manually; see
[authentication upgrade guidance](updating.md#compatibility-ranges).

Run the same command in development and from a built production image. It applies
both the Better Auth schema and application migrations for the selected
PostgreSQL or SQLite database without downloading a CLI:

```bash
bun run --cwd apps/api migrate:all
```

The command selects `src/migrate.ts` during development and `dist/migrate.js`
inside a built image, exits non-zero on failure, and is suitable for a Kubernetes
migration Job before a rolling deployment.

Commands that run at the same time, such as those of two overlapping deployments,
take turns: a later one prints `Waiting for another migration command on this
database to end`, starts when the first has ended, and then finds only what is still
to do. On PostgreSQL the whole run holds an advisory lock on a connection of its own,
which the server drops when the command's process dies. When only that connection is
lost, the command says so, finishes its step, and takes the lock again before the next
one. On SQLite each step takes the write lock and waits up to a minute for it. The
TypeORM CLI (`bun run typeorm`) and the commands of PodoKit 1.16.1 and earlier do not
take part.

On PostgreSQL a command waits without a limit. To see which connection it waits for:

```sql
SELECT pid, backend_start, client_addr, state FROM pg_locks JOIN pg_stat_activity USING (pid)
WHERE locktype = 'advisory' AND classid = 1886350955 AND objid = 2 AND granted;
```

`SELECT pg_terminate_backend(<pid>)` gives the lock to the next command. Use it only
when the command that holds it is gone or hangs: it does not stop that command.

- **Secure by default**: all module endpoints (jobs, storage, files, cache, …) are protected once `auth` is added.
- **Configure it in the admin Settings page, not env.** Social OAuth providers, SMTP, the
  server-enforced toggles (email verification, sign-up approval, automatic logout, breached-password check, account deletion, and —
  with the audit-log module — audit logging), and the feature flags (2FA, magic link, email OTP,
  username, multi-session, phone number, …) are all stored in the DB and **applied live — no
  restart** (paste a client id/secret and social login works on the next request). Only
  `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` are required env vars; the rest are optional
  fallbacks/overrides that the DB config takes precedence over (handy for secrets-manager
  injection in production). With `NODE_ENV=production` the API refuses to start with an unset
  or placeholder `BETTER_AUTH_SECRET`, or a `BETTER_AUTH_URL` that is not `https:` unless it
  is a loopback address such as `http://127.0.0.1:5002` (a desktop shell, for example).
- **Handing a toggle back to the environment.** Once saved, a server toggle keeps its stored
  value whatever its environment variable says (for example `AUTH_ALLOW_DELETE`).
  `GET /account/auth-config` lists the stored ones in `serverOverrides`, and
  `PUT /account/auth-config` with the toggle set to `null` (`{ "server": { "allowDelete": null } }`)
  removes the stored value, so the environment decides again. The generated end-to-end tests that
  change a toggle restore it this way, so running them leaves the server's settings as they were.
- **Starting before the migrations.** Better Auth checks the database schema and keeps a
  mismatch it found, such as missing tables when the API started before `migrate:all`. While it
  holds one, the API rebuilds the auth instance at most every 2 seconds on a request, so the first
  sign-in after `migrate:all` ran in another process or container succeeds without a restart.
- **The app name users see.** Authenticator apps show it as the TOTP issuer, browsers show it in
  the passkey prompt, and Better Auth uses it as its `appName`. `AUTH_APP_NAME` sets it; unset, it
  is the site name from the admin Settings (`site.name`, with `admin-dashboard`), then the project
  name the app was generated with (`AUTH_CONFIG_DEFAULTS` in `apps/api/src/auth/auth-config-store.ts`).
  A changed site name applies to new enrolments within the settings refresh, without a restart;
  authenticator entries made before keep their old label.
- **Application flags.** Declare the app's own on/off settings in the owned
  `apps/api/src/settings/app-flags.ts`, for example
  `export const APP_FLAG_DEFAULTS = { reportsEnabled: true } satisfies Record<string, boolean>;`.
  They are stored in `app_setting` with the feature flags, changed by an administrator with
  `PUT /account/settings` (`{ "reportsEnabled": false }`), read with
  `SettingsService.getBool("reportsEnabled")`, and returned to every caller as
  `appFlags` by `GET /account/capabilities`, so keep secrets out of them. A missing row keeps
  the default, so no migration is needed; a name PodoKit already uses fails at startup. With
  `admin-dashboard`, list them in `APP_FLAG_SETTINGS` to give each a switch on the Settings
  page (see [application settings](#application-settings)).
- **How settings changes reach every replica.** `auth_config` and `app_setting` share one
  in-process snapshot. The replica that handled a write applies it before responding. Other
  replicas run one version probe (row count and latest update time of both tables) at most every
  3 seconds, and read the tables again only when the probe changes, so they converge within
  3 seconds, deleted providers included. When the app has an events provider (`events-redis`
  across replicas), a write also publishes `config.changed` so the other replicas reload at once;
  without one they rely on the probe. An auth request waits for the probe at most
  `READINESS_CHECK_TIMEOUT_MS`; when the database answers later, the current configuration
  serves that request and the probe finishes in the background.
- **Social login is dynamic.** The "Social login" card manages providers add/edit/delete: pick
  any better-auth-supported provider (Google, GitHub, Apple, Microsoft, Discord, Kakao, Naver,
  … — see `auth/auth-config.ts` `SUPPORTED_SOCIAL_PROVIDERS`), paste its client id/secret, and it
  takes effect on the next request. Each provider is one `social.<id>` row in `auth_config`;
  removing it deletes the row. `GOOGLE_CLIENT_*` / `GITHUB_CLIENT_*` env vars still seed those two
  as a fallback. Enabled providers appear automatically on `/login`; OAuth failures return to the
  login origin through `errorCallbackURL`.
- **Sign-up approval is provider-independent.** Turn on *Sign-up approval* in Settings to mark
  every new self-registered account as pending, whether it came from email/password, Google,
  Apple, magic link, or another provider. Pending accounts cannot create a session and receive the
  stable `SIGNUP_APPROVAL_REQUIRED` code. Existing users, administrators made from `ADMIN_EMAILS`,
  and users created by an administrator remain approved. Turning the policy off auto-approves future registrations; it
  does not silently approve the existing queue. Approve those users from `/admin/users`.
- **Automatic logout is server-enforced.** Turn on *Automatic logout* in Settings and choose an
  idle period from 5 minutes through 7 days. Better Auth uses a sliding session expiration, while
  the generated browser runtime observes user activity across tabs, refreshes active sessions at
  a bounded cadence, and returns an inactive user to `/login`. Enabling or changing the policy
  resets existing session expirations from the change time, so it applies without a restart or a
  new sign-in. `AUTH_SESSION_IDLE_TIMEOUT_MINUTES` is the optional environment fallback; the DB
  setting takes precedence and `null` preserves Better Auth's default seven-day lifetime.
- **Closing public sign-up is provider-independent.** Turn off *Allow public sign-up* under
  Settings → General to reject every new self-registration path with the stable
  `PUBLIC_SIGNUP_DISABLED` code. Email, Google, Apple, magic-link, and future providers all use
  the same new-user database gate. Existing users can still sign in with any enabled method, and
  administrators can still create users deliberately from `/admin/users`.
- **Adding someone who signs in with Google (or another provider) while sign-up is closed.** In
  `/admin/users` → *Add user*, check *Sign in with Google only (no password)*; the option appears
  when a social provider is configured. The account is created without a password and with its
  email marked verified, so that person's first Google sign-in with the same address links to it
  instead of being refused. Better Auth links a provider sign-in to an existing account only when
  the account's email is verified (`account.accountLinking.requireLocalEmailVerified`, on by
  default), and an account created with a password starts unverified: its Google sign-in fails with
  `account_not_linked`. For such an account, use *Mark verified* in the manage dialog (shown even
  when email verification is off), and only for an address you know belongs to that person.
- **Use a stable HTTPS origin for development OAuth.** Keep portless `*.localhost` for normal
  multi-app work, then expose the web container through a Cloudflare Named Tunnel, reserved ngrok
  domain, or preview deployment for provider callbacks. Register the exact HTTPS origin and
  `/api/auth/callback/google`, and use a separate Google Cloud project/client for development.
  Admin Settings persists the displayed callback when the provider is saved, and `auth:configure`
  derives and persists it from `AUTH_SETUP_ORIGIN` unless `OAUTH_REDIRECT_URI` explicitly overrides
  it. Use `--redirect-only` to repair a stale callback while preserving the stored credentials and
  enabled state. See [OAuth development over HTTPS](oauth-development.md).
- **Automate provider and SMTP configuration.** Generated APIs include a redacting admin-API
  helper. Pass secrets through environment variables, never command arguments:

  ```bash
  export AUTH_SETUP_ORIGIN="https://example.com"
  export AUTH_SETUP_ADMIN_EMAIL="admin@example.com"
  export AUTH_SETUP_ADMIN_PASSWORD="<from-secret-manager>"
  export OAUTH_CLIENT_ID="<provider-client-id>"
  export OAUTH_CLIENT_SECRET="<from-secret-manager>"
  bun run --cwd apps/api auth:configure --provider google --require-signup-approval --dry-run
  bun run --cwd apps/api auth:configure --provider google --require-signup-approval
  bun run --cwd apps/api auth:configure --provider google --check-only
  ```

  The generated `.claude/skills/podokit-configure-auth` skill contains Google, Apple, SMTP relay,
  secret-handling, callback, and verification workflows.
- **Secrets are encrypted at rest**: OAuth client secrets and the SMTP password are stored with
  AES-256-GCM, the key derived from `BETTER_AUTH_SECRET` (never in the DB it protects). They are
  never returned to the browser (the API exposes only a `hasSecret` flag). Keep
  `BETTER_AUTH_SECRET` stable — rotating it makes previously-saved DB secrets undecryptable.
- **Database outages answer 503.** While PostgreSQL is unreachable, Better Auth endpoints such
  as `POST /api/auth/sign-in/email` and `GET /api/auth/get-session`, and every route that needs a
  session, answer `503` with `DATABASE_UNAVAILABLE` and `Retry-After` instead of `500`. Better
  Auth reports a failed query as a bare `500`, and its session lookup drops the cause, so after a
  server error the module runs `SELECT 1` on its pool, bounded by `READINESS_CHECK_TIMEOUT_MS`,
  and answers `503` only when that fails too. Client errors such as `401` and other `500` errors
  are passed on unchanged. A query that PostgreSQL leaves unanswered, for example while the
  server is paused, fails after `DB_QUERY_TIMEOUT_MS` (default `10000`), and the pool closes
  that connection and opens a new one instead of reusing it. The migration runner and
  `admin:bootstrap` run without that timeout: they import `./auth/maintenance-command` first,
  which also skips Better Auth's startup schema check for their process.
- **SQLite stores the steps of an action one by one.** With SQLite, Better Auth runs without
  transactions: one that stays open while a password is hashed fails with `SQLITE_BUSY_SNAPSHOT`
  as soon as the API writes to the same file. An action that fails halfway therefore keeps what
  it stored until then. For example, a sign-up cut short after its user was stored leaves an
  account without a password, which a password reset can still set. With PostgreSQL such an action
  is rolled back as a whole. A step that meets another connection's open transaction waits for it,
  for up to five seconds, while session lookups and the rest of the API go on (see
  [SQLite writes one at a time](providers.md#sqlite-writes-one-at-a-time)).
- **Bearer tokens (API/mobile clients)**: always on. Sign-in returns the session token in
  a `set-auth-token` response header; send it back as `Authorization: Bearer <token>` to
  authenticate without a cookie. Useful for native apps and server-to-server calls.
  The value is signed (`<token>.<signature>`, the same value as the session cookie) and
  must be sent unchanged: an unsigned session token, such as the `session.token` field
  returned by `get-session`, is ignored. Other bearer credentials, such as API keys or OAuth
  access tokens, therefore never trigger a session lookup.

  ```bash
  # grab the token from the sign-in response header, then call a protected route with it
  TOKEN=$(curl -si -XPOST localhost:5002/api/auth/sign-in/email \
    -H 'content-type: application/json' -d '{"email":"a@example.com","password":"password123"}' \
    | awk -F': ' 'tolower($1)=="set-auth-token"{print $2}' | tr -d '\r')
  curl -H "Authorization: Bearer $TOKEN" localhost:5002/account/me
  ```
- **Personal API keys**: a user creates a key under Account → API keys, or with
  `POST /account/api-keys` from a signed-in session, and sends it as
  `X-API-Key: pdk_…`. The key then acts as that user, so a script or an AI tool can do
  what the person does, within the key's **tier**:

  | Tier | Allowed |
  |---|---|
  | `read` | `GET`, `HEAD`, and `OPTIONS` requests only; anything else is refused |
  | `write` | Every method, except routes guarded by `requireAdmin()` (refused even for an administrator) |
  | `admin` | Also `requireAdmin()` routes, while the user is an administrator at request time |

  ```bash
  # from a signed-in session (cookie), once
  curl -b cookies.txt -XPOST localhost:5002/account/api-keys \
    -H 'content-type: application/json' -d '{"name":"ci","tier":"write","expiresInDays":90}'
  # then, from the tool
  curl -H 'x-api-key: pdk_…' localhost:5002/account/me
  ```

  - **Access is set by the server only.** The tier and scopes are stored in Better
    Auth's `permissions` field as `{ "access": ["write"], "scopes": ["workflow:approve"] }`,
    and the key's organization in `metadata` as `{ "organizationId": "…" | null }`.
    Better Auth's own `/api/auth/api-key/create` and `/api-key/update` are refused to
    HTTP callers (`API_KEY_FORBIDDEN`, reason `issue-through-account`), so no client
    can grant itself access. `admin` keys and `adminOnly` scopes can be issued only by
    a user who is an administrator. Keys made before tiers existed have no tier and do
    not authenticate; create a new one.
  - **Keys never manage credentials.** A key request is refused with 403
    `API_KEY_FORBIDDEN` (reason `account-management`) when it would create, update,
    or delete a key, change the password or email, enable or disable two-factor or
    passkeys, sign in or out, revoke a session, delete the account, impersonate, or
    read session tokens (`/list-sessions`). Guard your own routes of that kind with
    `AuthService.requireInteractiveSession(request)`.
  - **Your own administrator checks.** `requireSession()` returns the key's user, so
    `session.user.role` is `admin` for an administrator's `read` key too. Use
    `requireAdmin()` to guard a route, and `REQUEST_IDENTITY`'s `isAdmin(request)` where
    a route only widens its result for administrators. Both check the key's tier.
  - **Organizations.** A key made while an organization is active works only in that
    organization, and only while its user is a member. Its session carries the
    organization as `session.activeOrganizationId`. A request that names another one,
    by id, slug, team, invitation, or member, is refused with 403 `API_KEY_FORBIDDEN`
    (reason `organization`), and so is one that names something unknown. Lists of the
    user's organizations, teams, and keys hold only the key's organization; the key
    cannot create an organization, set a `parentOrganizationId`, list the user's
    invitations, or use Better Auth's `/api-key/list` and `/api-key/get`. A key made
    with no active organization has no such limit: it is judged by the user's role
    wherever it acts, like the user. The account page shows each key's organization.

    The limit covers Better Auth's organization endpoints and PodoKit's member and team
    routes. Administrator routes are application-wide, so an `admin` key passes them
    whatever its organization. In a route of your own that takes an organization, check
    it before the user's role:

    ```ts
    const { user } = await auth.requireOrganization(request, organizationId);
    const roles = await memberships.organizationRoles(user.id, organizationId);
    ```

    A route that finds its data by user id alone, such as one that lists the user's
    items in every organization, filters by
    `(await auth.apiKey(request))?.organizationId` when that is set.
  - **Scopes.** An app registers the extra capabilities a key can carry during module
    configuration, and checks them in a route:

    ```ts
    services.resolve(API_KEY_SCOPES).register({ id: "workflow:approve", labelKey: "workflows.scopes.approve", adminOnly: false });
    // in a handler: a signed-in person passes; a key needs the scope
    await auth.requireScope(request, "workflow:approve");
    ```

    `GET /account/api-key-scopes` lists them; the account page shows them as
    checkboxes with the `labelKey` message, hiding `adminOnly` scopes from users who
    are not administrators. An `adminOnly` scope applies only while the user is one.
  - **Reading the key.** `AuthService.apiKey(request)` returns the key's
    `ApiKeyIdentity` (`keyId`, `name`, `userId`, `tier`, `scopes`, `organizationId`) or
    null. For a key that arrives some other way, such as `Authorization: Bearer` on an
    MCP endpoint, `verifyApiKey(plaintext)` from `apps/api/src/auth/api-keys.ts`
    returns the identity, or null for an unknown, disabled, or expired key, and throws
    `API_KEY_FORBIDDEN` when the account is banned or the organization membership
    ended. The prefix is `API_KEY_PREFIX` (`pdk_`) from
    `@podosoft/podokit-contracts`, which also exports the tiers and error codes.
  - **Errors.** An unknown, revoked, disabled, or expired key is 401 `API_KEY_INVALID`;
    it never falls back to a cookie sent with it. A refusal is 403
    `API_KEY_FORBIDDEN` with `details.reason` (`read-only`, `admin-tier`,
    `account-management`, `organization`, `scope`, `account-unavailable`; the
    notifier adds `person-only` for a `write` or `admin` key on its Telegram link
    and action routes).
  - **Audit.** With the `audit-log` module, entries written while a key acts record the
    key's `id` and `name` in `metadata.apiKey`, next to the user.
  - **Limits.** Better Auth re-reads the stored session for its own admin endpoints
    (`/api/auth/admin/*`), and a key session has none, so keys cannot call them; admin
    keys act on the application's `requireAdmin()` routes. The `rate-limit` module
    counts personal-key requests by client address. The web app's `/api` proxy forwards
    `X-API-Key`.
- **Two-factor with backup codes**: when 2FA is enabled, the login page shows a
  second-factor step with a **"use a backup code"** option, so a user without
  their authenticator can still sign in with a one-time code. The account page
  lets them download the codes and regenerate a fresh set (invalidating the old).
- **Require two-factor** (admin Settings toggle, off by default): forces every
  user to enrol in 2FA before using the app — un-enrolled users are redirected to
  `/setup-2fa`, and the API rejects their requests (`TWO_FACTOR_REQUIRED`, via a
  global guard) until they do. Machine clients (api-key/bearer) are exempt. A
  personal API key acts as its user, so it is refused like that user's sessions.
- Security/audit modules build on this (they require `auth`).


### `mailer`

Reusable email sending. `auth` (and later `contact-form`) depend on it, so it is
usually added automatically.

```bash
npx @podosoft/podokit add mailer
```

```ts
import { sendMail, actionEmail } from "../mail/mailer"; // path relative to your file
await sendMail({ to: "a@example.com", subject: "Hi", text: "Hello", html: actionEmail(...) });
// Optional Reply-To, e.g. the visitor who filled in a form:
await sendMail({ to: "ops@example.com", subject: "Inquiry", text: "...", replyTo: "visitor@example.com" });
// Optional cancellation, e.g. a deadline:
await sendMail({ to: "ops@example.com", subject: "Alert", text: "..." }, { signal: AbortSignal.timeout(5_000) });
```

- **SMTP resolution** (applied live through the shared settings snapshot, within
  about 3 seconds): admin Settings page (DB, when `auth` is installed) → `SMTP_*`
  env → none, in which case messages are logged to the console so dev links stay
  grabbable. In production (`NODE_ENV=production`) only a warning that nothing was
  delivered is logged, never the message: it carries what people typed and sign-in
  links. The transport is rebuilt only when the SMTP settings change.
- Depends on no other module (reads the DB SMTP config defensively), so `auth`
  can require it without a cycle.
- **Cancellation**: with `{ signal }`, `sendMail` never hands the message to the
  transport once the signal has aborted, and rejects with the signal's reason as
  soon as it aborts. nodemailer's SMTP transport cannot cancel a connection it
  has already opened, so a send in flight is abandoned and ends at nodemailer's
  connection, greeting, and socket timeouts.
- **Override the transport** (e.g. a provider SDK) from the owned DI slot
  `apps/api/src/app.extensions.ts`: `import { setMailTransport } from "./mail/mailer"; setMailTransport(myTransport)`.


### `notifier`

Operator alerts — messages for the people who run the app (a new inquiry, a
sign-up awaiting approval, a failed job), not for end users. Requires `mailer`.

```bash
npx @podosoft/podokit add notifier   # also adds mailer
```

```ts
import { notifyOperators } from "../notify/notifier"; // path relative to your file
const result = await notifyOperators({
  title: "New inquiry",
  message: "A visitor sent the contact form.",
  url: "https://example.com/admin/inquiries/42",
  urlTitle: "Open inquiry",
  priority: 0, // -2 (lowest) … 1 (high); values outside are clamped
});
// result: { ok, channels: [{ channel: "pushover" | "email" | "webhook" | "targets", ok, skipped, error? }] }
```

- **Never throws.** Every enabled channel runs in parallel with a 5-second
  timeout (`AbortSignal.timeout`); one failing channel does not affect the
  others. Failures are logged with the channel name and a short reason only,
  never the message body. Link to an admin page with `url` rather than copying
  personal data into `message`.
- **Channels:** Pushover (form POST to `api.pushover.net`; title ≤ 250,
  message ≤ 1024, url ≤ 512, url title ≤ 100 characters — longer text is cut,
  a longer URL is dropped), email to every operator recipient through
  `sendMail`, and a webhook that receives a JSON body
  `{ "title", "message", "url", "priority" }`. A non-2xx response is a failure.
  A message cut to 1024 characters says so on every channel, as `notify()` does:
  Pushover and email end it with "Cut short here." (and "The rest is behind the
  link." when there is a `url`), the webhook body carries `"truncated": true`,
  and the copy routed through the notification rules is sent with
  `truncated: true`.
- **Configuration** (runtime settings convention): with `auth` installed, rows
  `notify.pushover`, `notify.email`, and `notify.webhook` in `auth_config`. The
  Pushover token and user key and the webhook URL are encrypted with the key
  derived from `BETTER_AUTH_SECRET` and never returned — the admin API reports
  `hasToken`, `hasUserKey`, and `hasUrl`. Changes apply without a restart (other
  replicas within about 3 seconds). Each field falls back to its environment
  variable: `PUSHOVER_APP_TOKEN`, `PUSHOVER_USER_KEY`, `NOTIFY_EMAIL_TO`
  (comma-separated), `NOTIFY_WEBHOOK_URL`. Without `auth`, the environment is the
  only source. A channel without its settings is skipped.
- **Admin Settings** (`admin-dashboard`): the *Notifications* tab has Pushover,
  Email, and Webhook cards with enable switches and a *Send test notification*
  button that shows each channel's result. Install `admin-dashboard` before
  `notifier` so the tab is registered.
- **Endpoints** (administrators only): `GET /admin/notifier/config`,
  `PUT /admin/notifier/config` (a secret set to `null` is removed so its
  environment variable applies again; a blank secret keeps the stored value),
  and `POST /admin/notifier/test`.
- **Custom channels** from `apps/api/src/app.extensions.ts`:

  ```ts
  import { setNotifyChannel, NotifyChannelError } from "./notify/notifier";
  setNotifyChannel("slack", {
    send: async (n, signal) => {
      const res = await fetch("https://example.com/slack-hook", { method: "POST", body: JSON.stringify({ text: n.title }), signal });
      if (!res.ok) throw new NotifyChannelError(`HTTP ${res.status}`);
    },
  });
  setNotifyChannel("email", null); // remove a built-in channel
  ```

  Throw `NotifyChannelError` for a reason that is safe to log and show; other
  errors are reported by their name or code only.
- **Tests:** the shipped specs post the webhook and a Pushover stand-in to the
  development sink (`/hooks/<name>`; start the API with
  `PUSHOVER_API_URL=http://localhost:8095/hooks/pushover`) and read email from
  Mailpit.
- The default channels above deliver inline, once. Events, targets, and rules
  (below) are delivered through the job queue with retries.

#### Events, targets, and rules

`notifyOperators()` sends one kind of alert to one set of channels. For
anything else, send an **event** and let administrators decide where it goes:

```ts
import { notify } from "../notify/notify-service"; // path relative to your file
await notify({
  event: "order.failed",            // lowercase letters, digits, and . _ : -
  severity: "warning",              // "info" (default) | "warning" | "critical"
  title: "Order 42 failed",
  message: "The payment was declined.",
  url: "https://example.com/admin/orders/42",
  urlTitle: "Open order",
  dedupeKey: "order-42",            // with a rule's throttle: one delivery per window
});
```

- A **target** is one destination with its own settings: Telegram (bot token,
  chat ID, optional topic ID), Slack, Discord, and Microsoft Teams (webhook URL;
  Teams takes the URL of a Workflows *Post to a channel when a webhook request
  is received* flow, which accepts Adaptive Cards only), ntfy (server, topic,
  optional access token), a signed webhook, Pushover, and email. Secret settings
  are encrypted with the key derived from `BETTER_AUTH_SECRET` and never
  returned.
- A **rule** sends events matching a pattern (`order.failed`, `order.*`, or `*`)
  at or above a minimum severity to one target, optionally throttled per dedupe
  key. Alerts sent with `notifyOperators()` are the event `operators`, so rules
  can route them to targets as well.
- **Delivery.** `notify()` records one delivery per selected target (the
  `notify_deliveries` table, also the log shown to administrators) and hands
  each to the job queue (`notifier.deliver`): up to five attempts with
  exponential backoff from 5 seconds, retrying only timeouts, 429, and 5xx. A
  message is cleared from the row once it is sent or has failed; the log keeps
  the title, status, attempts, and last error for 30 days. When the database
  refuses to store that a message was sent, only that is tried again, not the
  message; a process that stops before it is stored sends the message once more.
  The deliveries of one `notify()` are stored together and queued after that. It
  throws for an invalid request, and when the database refuses them: none is stored
  then, and calling it again reaches no target twice. A delivery left without a job,
  because the process stopped in between or its job failed for good, is queued again
  after half an hour. Without a jobs module, a delivery is attempted once, at once.
- **Long messages.** A message over 4000 characters is cut by `notify()`, and a
  channel cuts further to its service's limit. The title and the links stay whole;
  only the message is shortened, at a whole character, and it ends with a sentence
  saying so and pointing at the link ("Cut short here. The rest is behind the
  link.", also in Korean). Limits: Telegram 4096 characters, Slack 3000, Discord
  4096 (description), Teams 2000, ntfy 4096 **bytes**, Pushover 1024. A text
  inside its limit is sent unchanged. Pass `truncated: true` when you cut
  `message` yourself: every channel then adds the sentence once, and the webhook
  payload carries `truncated: true`.
- **From the BullMQ worker process**, which has no database, add a job to the
  `notifier.notify` queue (`NOTIFY_JOB`) with the same request; the API process
  sends it.
- **Webhook signature.** With a signing secret, the webhook target sends
  `X-Podokit-Timestamp` and `X-Podokit-Signature: sha256=<hex>`, an HMAC-SHA256
  of `<timestamp>.<body>`. Recompute it and reject old timestamps.
- **Private addresses.** A webhook, Slack, Discord, Teams, or ntfy URL whose host
  resolves to a loopback, private, link-local, or multicast address is refused,
  so a mistyped URL cannot reach the server's own network. List hosts that may
  (a self-hosted ntfy) in `NOTIFY_PRIVATE_HOSTS`, comma-separated.
- **Actions.** A notification can carry buttons that a signed-in person
  confirms on the web app's `/notify/a/<token>` page (from `admin-dashboard`):

  ```ts
  import { notify, setNotifyActionHandler } from "./notify/notify-service";
  // apps/api/src/app.extensions.ts: what the action does.
  setNotifyActionHandler("refund.decide", {
    authorize: ({ userId }) => isFinanceUser(userId), // optional; default: any signed-in person
    run: async ({ payload, userId }) => {
      await decideRefund(payload as { order: number; approve: boolean }, userId);
      return "Refund recorded";
    },
  });
  // Anywhere in the API:
  await notify({ event: "refund.requested", title: "Refund order 42?", message: "…", actions: [
    { handler: "refund.decide", label: "Approve", payload: { order: 42, approve: true }, style: "primary" },
    { handler: "refund.decide", label: "Reject", payload: { order: 42, approve: false }, style: "danger" },
  ] });
  ```

  Each button is a one-time link (24 hours by default, `actionTtlSeconds` up to
  7 days); only a hash of its token is stored. The confirmation page and the
  sign-in it needs come with `admin-dashboard`; without it, serve your own page
  that calls `GET` and `POST /notify/actions/{token}`. The first confirmed choice
  answers the notification and later ones get `409 ACTION_USED`; a handler that
  throws releases it so the person can try again, so make `run` safe to repeat.
  Links point at `NOTIFY_LINK_ORIGIN`, else the first `CORS_ORIGIN`.
- **Telegram buttons that decide in the chat.** Turn on *Answer buttons in
  Telegram* on a Telegram target and each action becomes a row of two buttons:
  one that decides in the chat and *&lt;label&gt; on the web*, the action's
  signed link, so a person who has not linked Telegram, or anyone while nothing
  reads the bot's updates, still decides on the web page (the notification's own
  `url` stays a link button). The chat button carries `pkn:` and a 16-character
  random id of the action row, never the link token or the payload (Telegram
  allows 64 bytes).
  - **Who decides.** A person links their Telegram account under *Account →
    Notifications*: *Create link code* shows `/start <code>` (and an *Open
    @bot* link) to send to the bot in a private chat. The code works once and
    for 10 minutes; only its hash is stored and it is never logged. One sent in a
    group chat, where others could reuse it, stops working. A press from
    a Telegram account nobody linked, or whose app user is banned, is answered
    with an alert and decides nothing. A linked press goes through the same
    `authorize` check and the same single claim as the web link, so a link and
    a button decide once in total, whichever comes first.
  - **After a decision** the bot answers the press with the handler's result
    and edits the message: the deciding rows, web links included, are removed
    and *Decided: &lt;choice&gt; by &lt;name&gt;* is added under the text. A web
    link opened later says the notification was already answered. A later press on a
    message that was answered elsewhere (on the web, or in another chat) gets the
    decision and the same edit; one past its expiry gets *Expired*.
  - **One reader per bot.** The app reads the bot's updates with `getUpdates`
    long polling in a scheduled job (`notifier.telegram`, every 10 seconds,
    each run polling for up to 8), so it needs a jobs module (`jobs-local` or
    `bullmq`); without one, the message carries the web links only. A lease in
    `notify_telegram_bots` lets one process at a time read a bot, and the next
    update offset is kept there, so a restart or another replica does not
    handle a press twice. The job is scheduled only while an enabled target
    has the switch on.
  - **The bot must be this app's alone.** Telegram gives a bot's updates to one
    reader: a webhook or another program polling the same bot makes Telegram
    answer `409 Conflict`. The app then backs off (30 seconds, doubling up to 10
    minutes) and shows the error on the target. Webhook mode is not supported.
- **Languages.** A request can carry its text in other languages, plain JSON
  that survives the `notifier.notify` queue:

  ```ts
  await notify({
    event: "refund.requested",
    title: "Refund order 42?",                // the app's default language
    message: "The customer asked for a refund.",
    url: "https://example.com/admin/orders/42",
    urlTitle: "Open order",
    localized: {
      ko: { title: "주문 42 환불?", message: "고객이 환불을 요청했습니다.", urlTitle: "주문 열기" },
    },
    actions: [{ handler: "refund.decide", label: "Approve", labels: { ko: "승인" }, payload: { order: 42 } }],
  });
  ```

  Each target is written in one language. A target's *Language* setting
  (`settings.locale`, every channel) names it; *Automatic* (empty, the default)
  uses the preferred language of the app account a private Telegram chat is
  linked to (*Account → Notifications*), or of the one account an email target is
  addressed to, and otherwise the site language (*Settings → General*). The target
  gets the `localized` entry for its language (the same tag, then the same base
  language: `ko` serves `ko-KR`) and each action's `labels` entry; without one it
  gets `title`, `message`, `urlTitle`, and `label` as sent, so a request without
  `localized` is delivered as before. Keys are language tags, at most 20; a
  `localized` entry needs `title` and `message`. The notifier's own words follow
  the same language, in English and Korean: *&lt;label&gt; on the web*, *Open*,
  the target test message and its *Open settings* button, *Decided: … by …*,
  and the bot's replies (a pop-up answer uses the language of the person who
  pressed). The confirmation page shows the action's title and label in the
  page's language (`GET`/`POST /notify/actions/{token}?locale=ko`; without
  `locale`, the viewer's preferred language, then the site's). Languages other
  than English and Korean get the app's `localized` text with English fixed words.
- **Admin Settings:** the *Notifications* tab has *Default channels*,
  *Targets* (add, edit, test, remove), *Rules*, and *Delivery log* tabs.
- **Endpoints:** administrators: `GET /admin/notifier/channels`,
  `GET`/`POST /admin/notifier/targets`, `PATCH`/`DELETE /admin/notifier/targets/{id}`,
  `POST /admin/notifier/targets/{id}/test`, `GET`/`POST /admin/notifier/rules`,
  `PATCH`/`DELETE /admin/notifier/rules/{id}`, `GET /admin/notifier/deliveries`
  (`status`, `limit`, `before`); any signed-in person: `GET`/`POST /notify/actions/{token}`,
  and `GET`/`POST`/`DELETE /notify/telegram/link` for their own Telegram link
  (`POST` returns a new code with `Cache-Control: no-store`). Taking an action and
  creating or removing a Telegram link need the person's own session: a linked
  account and a button both decide as that person, so a request made with an API
  key gets 403 `API_KEY_FORBIDDEN` there. The reason is `person-only` for a
  `write` or `admin` key; a `read` key is refused before the route runs, as on
  every `POST` and `DELETE`, with reason `read-only`. An administrator acting as
  the person (the admin plugin's impersonation) gets the same 403 with reason
  `person-only`. A button pressed in Telegram is not an HTTP request and works as
  before.
- Changing the default channels, a target, or a rule, and taking an action, is
  recorded in the audit log when `audit-log` is installed (which settings
  changed, never their values).
- Linking and unlinking a Telegram account, and the channel a decision came
  through (`via: "link"` or `"telegram"`), are recorded in the audit log too.
- `TELEGRAM_API_URL` points the Telegram channel and the update reader at a
  stand-in for tests. The dev sink (`infra/docker/sms-sink.mjs`) is one:
  `TELEGRAM_API_URL=<sink>/hooks/telegram` records each call as
  `telegram/<method>` under `GET /hooks`, and `getUpdates` serves the updates a
  test posts to `POST /telegram/updates`.

### `bullmq`

Background jobs with [BullMQ](https://docs.bullmq.io): a demo queue, enqueue/
status endpoints on the API, and a **separate worker process** that consumes
jobs (the standard production shape — workers scale independently of the API).
Needs Redis and is active when the `jobs` capability selects `bullmq`.

The module installs BullMQ 6 and its ioredis driver. If application code calls
BullMQ directly, migrate legacy repeatable jobs to Job Schedulers before
upgrading. The shared `JobQueue.schedule` API stays the same. Both providers
use cron-parser 5 and default to UTC when no time zone is set.

```bash
npx @podosoft/podokit add bullmq
bun install
docker compose -f infra/docker/docker-compose.yml up -d   # postgres + redis

# terminal 1 — API (producer)
bun run dev
# terminal 2 — worker (consumer)
bun run --cwd apps/api dev:worker

curl -XPOST localhost:5002/jobs -H 'content-type: application/json' -d '{"text":"hello"}'
curl localhost:5002/jobs/<id>   # waiting -> active -> completed
```

Without the worker running, jobs stay `waiting`; start the worker and they complete.

The API adds and reads jobs over one producer connection that fails fast
instead of waiting for Redis. While Redis is down, `POST /jobs`, `GET /jobs/{id}`,
and every other `JOBS` call answer `503` with `JOBS_UNAVAILABLE` and
`Retry-After` at once. A command that Redis does not answer within
`REDIS_COMMAND_TIMEOUT_MS`, for example while the server is paused, fails the
same way, and the connection is replaced. The API starts while Redis is down,
reconnects the producer in the background like its other dependencies, and
reports it as the `jobs` readiness check. Workers keep BullMQ's blocking
connections, which wait for Redis instead of failing, and reconnect by
themselves with the same backoff, from 250 ms up to 5 seconds, so they resume
processing shortly after Redis returns. A job whose enqueue timed out may still
be added if the server resumes; pass `deduplicationKey` when a retried enqueue
must not create a second job.

Every job `enqueue()` adds carries `removeOnComplete` and `removeOnFail` counts,
100 completed and 1000 failed by default or the `keepCompleted` and `keepFailed`
it was given, so jobs that are never scheduled no longer stay in Redis forever;
`backoff` becomes the job's BullMQ backoff, and `process()` passes `concurrency`
to its worker. See [Job options](providers.md#job-options).

The worker process (`main-worker.ts`) consumes the demo queue and the queues
that `configureWorkers(setup)` in the owned `apps/api/src/worker.extensions.ts`
returns, one BullMQ worker per queue. Open what the processors need there and
release it with `setup.onClose`, which runs after the workers stop:

```ts
// apps/api/src/worker.extensions.ts
export async function configureWorkers(setup: WorkerSetup): Promise<WorkerDefinition[]> {
  const database = new Database(validateEnv(process.env));
  setup.onClose(() => database.close());
  return [{ queue: "reports", processor: (job) => buildReport(database, job.data), options: { concurrency: 2 } }];
}
```

Two workers for one queue fail at startup.

### `jobs-local`

A database-persistent job queue with an embedded worker in the API process. It
implements the same `JOBS` contract as BullMQ and is selected with:

```bash
podo provider set jobs local --apply
```

Use it for desktop and single-process applications. It does not start a separate
worker and must not be scaled to multiple API replicas. The worker creates its
table and starts polling once the database is reachable, so an API that starts
while PostgreSQL is down begins processing jobs when it returns.

A running job records a heartbeat every 10 seconds. A job left `active` by a
process that stopped (a restart, a crash, or a deploy) has no heartbeat for 60
seconds and is then queued again, as BullMQ does with stalled jobs. That run
counts as an attempt and one more run is allowed, so a job whose process stops
again fails with "The process running this job stopped before the job
finished" instead of looping.

Expect every job to run at least once, not at most once. How a job ended is stored
after its handler returns, and a refused write is tried again for as long as the
process lives, so a finished job does not run again because the database was away.
A process that stops between the two leaves no record, and the job runs again from
the start, also one with `attempts: 1`. Keep handlers idempotent, and give a request
that must not be repeated a key its receiver knows, such as the job's id.

A failed job keeps its error's message, up to 2000 characters, without the NUL
characters that PostgreSQL refuses. When the database still refuses the text after
three tries, the job fails with "The job failed with an error text that the database
does not accept". A job claimed while the API shuts down, whose handler did not
start, goes back to the queue and does not lose an attempt.

`process()` resolves to a function that removes the handler. Jobs of that name then
wait in the queue for a new handler or the next process, as with BullMQ. While the app
starts, a job whose handler is not registered yet waits too, and the jobs of handlers
that are registered run. Once every start hook has finished, a job whose name never had
a handler in the process fails with "No handler is registered for job ...", so register
handlers in `configure`, in a plugin or in `services.onStart()`, not later.

Handlers registered without a `concurrency` share one slot, so they run one job
at a time between them; a handler registered with
`process(name, handler, { concurrency })` runs up to that many of its jobs at
once beside them. A failed job with attempts left runs again after its
`backoff`, or at the next poll without one. Each row keeps its finished-job
limits and backoff in an `options` column, which the worker adds to a table an
earlier version created. When a job finishes, the older finished jobs of its
name beyond its limits are deleted, including ones an earlier version left. See
[Job options](providers.md#job-options).

**Deployment.** The worker is a separate process, so `podo add bullmq` also adds:

- `infra/k3s/worker-deployment.yaml` — runs the API image with `bun dist/main-worker.js` (no Service/Ingress).
- `infra/docker/worker.compose.example.yml` — an example worker service for a containerized Compose deployment.

Run it in production as `bun run --cwd apps/api start:worker` (or the container
command `bun dist/main-worker.js`).

### `object-storage-s3`

S3-compatible object storage that works with **AWS S3 and MinIO-compatible servers**,
selected by the `STORAGE_PROVIDER` env var (`minio` or `aws`). Local development
uses a pinned [Silo](https://github.com/pgsty/silo) image. Provides a `StorageService`
(put, buffered `get`, streamed `open`, `stat`, paged `list`, delete, and presigned URLs) and demo
`/storage` endpoints. `open(key)` sends one GET and takes the object's metadata
from its response, reading objects up to 2 MiB (`IN_MEMORY_READ_BYTES`) into
memory so responses built from them keep their `content-length`; larger objects
stream, chunked. Read or
cancel the body it returns. Prefer it to `get` for anything that can be large.
The Compose service and file keep their `minio` names for existing endpoints.

**Security note:** the demo endpoints require the `auth` module and an
**administrator** session (401 without a session, 403 for other users). `:key`
is a single name such as `hello`, stored as the object `demo/hello`. Names with
slashes (including an encoded `%2F`) or a leading dot are rejected, so the demo
cannot read or overwrite objects owned by other features, such as uploads,
profile images, or the site favicon. Objects written by earlier versions at the
bucket root are no longer reachable through these routes.

```bash
npx @podosoft/podokit add object-storage-s3
bun install

# local dev with Silo
docker compose -f infra/docker/docker-compose.yml -f infra/docker/minio.compose.yml up -d
bun run dev

# sign in as an administrator (for example an ADMIN_EMAILS account)
curl -c cookies.txt -XPOST localhost:5002/api/auth/sign-in/email \
  -H 'content-type: application/json' -d '{"email":"admin@example.com","password":"<password>"}'
curl -b cookies.txt -XPUT localhost:5002/storage/hello -H 'content-type: application/json' -d '{"content":"hi"}'
curl -b cookies.txt localhost:5002/storage/hello            # hi (streamed, with ETag)
curl -b cookies.txt localhost:5002/storage/hello/presigned  # { url } for demo/hello
```

**Providers** (set in `.env`):

- **Silo or MinIO-compatible storage** (default, for dev): `STORAGE_PROVIDER=minio`, `S3_ENDPOINT=http://localhost:9000`, `S3_FORCE_PATH_STYLE=true`, `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY`.
- **AWS S3**: `STORAGE_PROVIDER=aws`, remove `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE=false`, real credentials, and a pre-created bucket/region.

The same native `Bun.S3Client` code path serves both — only configuration differs.
The module registers a bucket probe with `/health/ready`, so an unavailable or
unauthorized bucket removes the API pod from service without failing liveness.

`OBJECT_STORAGE.put` streams large and streamed bodies as a multipart upload
with bounded memory, and the store implements the runtime multipart API
(`createMultipartUpload`, `uploadPart`, `completeMultipartUpload`,
`abortMultipartUpload`) for uploads split across requests. Bun's `S3Client`
has no multipart calls, so these requests are signed with AWS Signature
Version 4 from the same `S3_*` settings; set `S3_ACCESS_KEY_ID` and
`S3_SECRET_ACCESS_KEY` (or `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, and
`S3_SESSION_TOKEN` or `AWS_SESSION_TOKEN` for temporary credentials). Keys
with `.` or `..` segments are rejected for writes because a request URL would
resolve them to another key. On AWS, add an `AbortIncompleteMultipartUpload`
lifecycle rule so abandoned uploads stop accruing storage. See
[Object storage writes](providers.md#object-storage-writes).

Applications that wrote their own S3 multipart writer to store large files
can call `put` with the stream, or the multipart API, instead.

### `object-storage-local`

Atomic, path-confined object storage rooted at `LOCAL_STORAGE_PATH`. It rejects
absolute paths, traversal, and symbolic-link escapes and implements the same
`OBJECT_STORAGE` contract as S3.

```bash
podo provider set object-storage local --apply
```

Use an absolute path for packaged or production applications and back it up with
the database. Local files are single-host and require one API replica.

In container development (`podo dev`), the API keeps the default
`LOCAL_STORAGE_PATH=./data/files` under `apps/api/data`, which `podo dev` mounts
from the named volume `podokit-api-data`. The files survive when Compose
recreates the container, for example after a dependency or image change.
`podo dev down -v` removes the volume. If `.env.docker` points
`LOCAL_STORAGE_PATH` elsewhere, add a volume for that path in
`compose.dev.yaml`.

**Security note:** download URLs work like S3 presigned URLs.
`getDownloadUrl()` returns `/files/content/<key>?expires=…&signature=…`, signed
with HMAC-SHA256 and valid for one hour by default (at most seven days).
`GET /files/content/*` is public but serves an object only for an unaltered,
unexpired signature; anything else returns 403 `DOWNLOAD_URL_INVALID`. The
signing key is created on first use at
`LOCAL_STORAGE_PATH/.podokit/download-url.key` with mode `0600`; deleting it
invalidates every issued URL. Unsigned `/files/content/...` URLs issued by
earlier versions stop working, so store object keys rather than URLs and request
a fresh URL when needed.

The module serves the same administrator-only demo routes as `object-storage-s3`
(`PUT /storage/:key`, `GET /storage/:key`, `GET /storage/:key/presigned`),
confined to `demo/`.

Downloads and demo reads carry `etag` and `last-modified`, and a matching
`If-None-Match` receives `304`. Objects up to 2 MiB (`IN_MEMORY_READ_BYTES` from
`@podosoft/podokit-runtime`) are read whole before the response is built, so it
carries `content-length`. Larger objects stream from disk in 64 KiB chunks
through a JavaScript `ReadableStream`, which Bun sends with
`Transfer-Encoding: chunked` and without the length; a `304` for them opens no
file.

Streamed `put` bodies are written to a temporary file and renamed into place.
Multipart uploads keep their parts under
`LOCAL_STORAGE_PATH/.podokit/multipart/<uploadId>/` and follow the same rules
as S3, including the 5 MiB minimum for every part but the last. Uploads idle
for longer than `LOCAL_STORAGE_MULTIPART_MAX_AGE` seconds (default 86400) are
removed when a later upload starts.

### `file-upload`

A multipart upload endpoint and resumable chunked uploads that store files
through the `OBJECT_STORAGE` contract and return a download URL. `podo add
file-upload` automatically adds the selected S3 or local implementation.

```bash
npx @podosoft/podokit add file-upload   # also adds the selected provider
bun install
docker compose -f infra/docker/docker-compose.yml -f infra/docker/minio.compose.yml up -d
bun run dev

curl -b cookies.txt -F 'file=@./photo.png' localhost:5002/files
# → { key, url }  (presigned for S3, a signed API path for local storage)
curl -b cookies.txt localhost:5002/files/uploads%2F<userId>%2F<file>/url
# → { url }  (owner or administrator only)
```

**Security note:** uploads are stored per user as
`uploads/<userId>/<uuid>-<name>`. `GET /files/:key/url` takes the full key,
URL-encoded as one path segment, and presigns it only for:

- the user whose id is the key's owner segment, or
- an administrator, who may presign any upload key.

Other signed-in users receive 403 `FILE_FORBIDDEN`. Keys outside `uploads/`,
such as profile images or the site favicon, return 404 `FILE_NOT_FOUND` for
everyone, so the endpoint can no longer presign arbitrary objects. Add the `auth`
module so uploads have an owner. In an app without `auth`, uploads keep the
unowned `uploads/<uuid>-<name>` format and every caller may presign them, as
before.

Uploads stored by earlier versions use that unowned format. Once `auth` is
installed, only administrators can presign them. To return such files to their
owners, move each object to `uploads/<userId>/<name>` using ownership your
application already records.

#### Resumable uploads

`POST /files` takes the whole file in one request, so it is bounded by the web
server's `BODY_SIZE_LIMIT` and restarts from zero when the connection drops.
For large files, the module also provides resumable uploads: the client creates
an upload session, sends the file in numbered parts, and completes it. Each
part is streamed into an object storage multipart upload without being
buffered whole, a failed part is simply sent again, and a client that lost its
place reads which parts the server already has.

Sessions and received parts are stored in the database
(`file_upload_sessions` and `file_upload_parts`), never in process memory, so
any API replica can serve any request of an upload. Every state change is a
conditional `UPDATE`: two concurrent completes produce one object, and replicas
sweeping expired sessions at the same time never abort the same upload twice.
Run the migration after adding the module:

```bash
bun run --cwd apps/api migrate:all
```

In the browser, use the managed helper `$lib/uploads`:

```ts
import { resumeUpload, uploadFile } from "$lib/uploads";

const controller = new AbortController();
const stored = await uploadFile(file, {
  onProgress: (sent, total) => (progress = sent / total),
  onSession: ({ id }) => localStorage.setItem("upload", id), // to resume after a reload
  signal: controller.signal, // abort() cancels the upload on the server
});
// stored = { id, status: "completed", key, size, contentType, url }

// After a reload, with the same File:
await resumeUpload(localStorage.getItem("upload") ?? "", file);
```

`uploadFile` sends three parts at a time (`concurrency`), retries a part that
fails with a network error, 408, 425, 429, or 5xx up to five times (`retries`)
with exponential backoff from 500 ms (`retryDelayMs`), and waits for the
server's `Retry-After` when there is one. In a browser with the default client,
parts go out with `XMLHttpRequest`, so `onProgress` reports bytes as they are
sent. With a custom `client`, or where `XMLHttpRequest` does not exist (tests,
server-side code), parts use the client's `fetch` and progress advances as each
part is stored. The reported value never decreases: the bytes of a part that
fails stop counting, and progress holds until its retry passes them. Aborting
the signal stops the transfer, including the requests in flight, and deletes the
session.

The HTTP contract, as the API receives it (the browser calls the same paths
under `/api`):

| Request | Body | Response |
| --- | --- | --- |
| `POST /files/uploads` | `application/json`: `{ filename, size, contentType? }` | `201 { id, partSize, partCount, expiresAt }` |
| `PUT /files/uploads/{id}/parts/{partNumber}` | `application/octet-stream`, the part's bytes, `Content-Length` equal to `partSize` (the last part holds the remainder) | `200 { partNumber, size }` |
| `GET /files/uploads/{id}` | | `200 { id, status, filename, contentType, size, partSize, partCount, receivedParts, expiresAt, key? }` |
| `POST /files/uploads/{id}/complete` | `application/json`: `{}` | `200 { id, status: "completed", key, size, contentType, url }` |
| `DELETE /files/uploads/{id}` | | `204` |

Parts may arrive in any order, and sending a part again replaces it. `status`
is `open`, `completing`, `completed`, or `aborted`; `key` appears once the upload
has completed. Completing a completed upload returns the same result, and
deleting an aborted one succeeds. Uploads are stored as
`uploads/<userId>/<id>-<filename>`, so `GET /files/{key}/url` presigns them like
any other upload.

| Error code | Status | Meaning |
| --- | --- | --- |
| `UPLOAD_NOT_FOUND` | 404 | No such session, it belongs to another user, or storage no longer has it. Other users always receive 404, never 403. |
| `UPLOAD_SIZE_INVALID` | 400 | `size` is not a positive whole number of bytes. |
| `UPLOAD_TOO_LARGE` | 413 | `size` is above `FILE_UPLOAD_MAX_BYTES`. |
| `UPLOAD_PART_OUT_OF_RANGE` | 400 | The part number is not between 1 and `partCount`. |
| `UPLOAD_LENGTH_REQUIRED` | 411 | The part was sent without `Content-Length`. |
| `UPLOAD_PART_SIZE_MISMATCH` | 400 | `Content-Length`, or the body actually received, differs from the part's size. |
| `UPLOAD_INCOMPLETE` | 409 | Complete was called before every part arrived; read the status and send the missing parts. |
| `UPLOAD_COMPLETING` | 409 | Another request is completing the upload; retry shortly. |
| `UPLOAD_COMPLETED` | 409 | A part or delete arrived after completion. |
| `UPLOAD_INVALID_PART` | 409 | Storage rejected a stored part as changed; send the parts again. |
| `UPLOAD_CONFLICT` | 409 | The upload changed state while a part was being stored; read the status. |
| `UPLOAD_EXPIRED`, `UPLOAD_ABORTED` | 410 | The session expired or was cancelled; start a new upload. |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | A POST without `application/json` or a part without `application/octet-stream`. |
| `ORIGIN_NOT_ALLOWED` | 403 | A browser `Origin` outside `CORS_ORIGIN`. |

The content-type rule keeps every cross-origin browser call to these routes
from being a CORS "simple" request: the browser must send a preflight first,
and the API's CORS refuses origins outside `CORS_ORIGIN`. This matters because
a direct API path skips the web server's cross-site form check. A browser
`Origin` header outside `CORS_ORIGIN` is also rejected outright; requests
without one, such as `curl`, are authenticated by the session alone.

| Variable | Default | Purpose |
| --- | --- | --- |
| `FILE_UPLOAD_MAX_BYTES` | `1073741824` (1 GiB) | Largest file one upload may hold. |
| `FILE_UPLOAD_PART_BYTES` | `8388608` (8 MiB) | Part size, at least 5 MiB (the S3 minimum). Files that would need more than 10,000 parts get larger parts, in whole MiB. |
| `FILE_UPLOAD_SESSION_TTL` | `86400` | Seconds an unfinished upload may sit idle; each stored part restarts the clock. With local storage, keep it at or below `LOCAL_STORAGE_MULTIPART_MAX_AGE`. |
| `FILE_UPLOAD_SWEEP_INTERVAL` | `300` | Seconds between sweeps that abort expired uploads, retry failed storage aborts, and delete finished sessions a TTL after they end. `0` turns the sweep off. |
| `FILE_UPLOAD_RATE_LIMIT_MAX` | `3000` | Part uploads per caller in each `RATE_LIMIT_TTL` window. |

The part size of the largest allowed upload must fit in the API's request body
limit (`API_MAX_REQUEST_BODY_SIZE`, 128 MiB by default, or `apiServerOptions`);
the API refuses to start otherwise. The S3 provider holds each part in memory
while it sends it, so keep parts in the tens of MiB: three 8 MiB parts in flight
added about 47 MiB of API memory in a 40 MiB upload to Silo. With the
`rate-limit` module installed, part uploads count against their own
`file-uploads` budget instead of the general one.

**Parts go past the web server.** Parts are larger than the web server's
`BODY_SIZE_LIMIT` (3 MiB by default), so a production build answers `413` if
they go through the `/api` proxy. The module declares `/api/files/uploads/` as a
[direct API path](deployment.md#direct-api-paths), and `podo add file-upload`
lists it in `.podokit/dev.json` for `podo dev` and in `exposure.apiPaths` of
every deployment profile under `.podokit/deploy/`:

```json
{
  "exposure": {
    "apiPaths": ["/api/files/uploads/"]
  }
}
```

`podo deploy init` adds it to profiles created later, and `podo remove
file-upload` takes it out again. A profile that cannot take the path, such as a
Kubernetes profile with `nodePort` exposure, is left unchanged and reported; see
[Module direct API paths](#module-direct-api-paths). The Vite development server
sets no body limit, so `bun run dev` without a gateway also accepts the parts
through the proxy. Requests on the direct path reach the API with the gateway's
timeouts; see [direct API paths](deployment.md#direct-api-paths) for raising
Traefik's read timeout on slow connections.

### `sse`

Server-Sent Events scoped by topic and audience. The module provides:

- `GET /events/stream?topics=a,b` for signed-in users.
- `POST /events`, a broadcast tool for administrators.
- `EventsService`, which any module (a queue processor, for example) uses to
  publish.
- A browser helper in `$lib/events` that shares one `EventSource` per tab.

```bash
npx @podosoft/podokit add sse
bun run dev

# terminal 1 — stream as a signed-in user
curl -N -b cookies.txt 'localhost:5002/events/stream?topics=message'
# terminal 2 — publish as an administrator
curl -b admin-cookies.txt -XPOST localhost:5002/events \
  -H 'content-type: application/json' -d '{"message":"hello"}'
```

The selected `events` provider supplies the transport. `events-memory` is bounded
to one API process. `events-redis` uses the shared `REDIS_URL` or individual Redis
settings, creates dedicated publish/subscribe connections, and delivers across
API replicas. A Redis-configured application fails readiness instead of silently
falling back to process-local delivery.

#### Publishing

Modules publish an envelope with a topic, an optional audience, and JSON data:

```ts
const events = services.resolve(SSE_EVENTS);
events.publish({
  topic: "orders",
  audience: { userIds: [order.ownerId] },
  data: { orderId: order.id, status: "shipped" },
});
```

- `topic` and the optional `id` use letters, digits, `.`, `_`, `:`, and `-`,
  start with a letter or digit, and have at most 128 characters.
- `audience` limits who receives the event:
  - `userIds` matches the listed users.
  - `roles` matches users who hold any listed role.
  - `organizationId` matches users whose active organization is that one.
- When an audience sets several fields, a user must match every one of them.
  `{ organizationId: "o1", roles: ["admin"] }` reaches only the administrators of
  `o1`.
- An empty list such as `userIds: []` reaches nobody. An audience with no fields
  is rejected, because it is usually a recipient list that failed to resolve.
- Without an audience, every stream subscribed to the topic receives the event.

`publish()` is best-effort for domain operations that already committed their
state. Use `publishAsync()` when the caller must know that delivery failed, and
`publishLocal()` only for an event that another channel has already fanned out
to every API replica. For an invalid envelope, `publish()` and `publishLocal()`
throw `InvalidEventError` and `publishAsync()` rejects with it. Events are
at-most-once invalidation hints, so clients must reload authoritative state after
a resync or reconnect.

#### Subscribing

A stream needs a signed-in user. Each stream lists its topics in `topics`, up to
32 comma-separated names. Without `topics`, the stream carries every topic that
has no authorizer. The stream answers:

- 401 `AUTH_REQUIRED` without a user.
- 400 `EVENTS_TOPICS_INVALID` for a malformed list.
- 403 `EVENTS_TOPIC_FORBIDDEN` when an authorizer refuses a topic.
- 429 `EVENTS_STREAM_LIMIT` when the user already holds
  `SSE_MAX_STREAMS_PER_USER` open streams (default 8) on that API replica.

The stream limit refuses the new stream instead of closing an older one, because
a closed stream reconnects and would then refuse another tab in turn.
`$lib/events` retries a refused stream with backoff, so a tab connects once
another closes. Each replica counts only its own streams, so with several
replicas behind a load balancer a user can hold up to that many streams on each.

Any signed-in user may subscribe to a topic by default. Register an authorizer to
restrict a topic, or a pattern ending in `*` to restrict every topic with that
prefix. Every authorizer that matches a topic must allow the subscriber, and a
guarded topic must be requested by name:

```ts
const events = services.resolve(SSE_EVENTS);
events.topics.register("admin-alerts", (subscriber) => subscriber.roles.includes("admin"));
events.topics.register("project:*", async (subscriber, topic) =>
  projects.isMember(topic.slice("project:".length), subscriber.userId)
);
```

The stream resolves the subscriber's user id, roles, and active organization
once, when it connects, from the request identity (`roles(request)` and
`activeOrganizationId(request)`; the `auth` module implements both from the
session). Register an `EVENT_IDENTITY` in `app.extensions.ts` only to replace
that mapping, for example with application-specific roles:

```ts
import type { ServiceRegistry } from "./core/services";
import { EVENT_IDENTITY } from "./events/events.module";

export function configureServices(services: ServiceRegistry): void {
  services.register(EVENT_IDENTITY, {
    subscriber: async (request) => {
      const user = await currentAppUser(request); // your own lookup
      return user ? { userId: user.id, roles: user.roles, organizationId: user.teamId } : undefined;
    },
  });
}
```

Because the identity is fixed at connect, a stream ends after 30 minutes. The
client reconnects and is authorized again, so a revoked session or a removed role
stops receiving events within that time.

When the API starts shutting down, every open stream ends cleanly at once, and a
stream opened after that ends right after its `retry` line. Clients reconnect to
another replica instead of holding the stopping process until it is killed; see
[shutdown](templates.md#shutdown).

#### Wire format

The stream starts with `retry: 3000`. Each data event is a default `message`
event, so `EventSource.onmessage` receives it. Its data is `{ topic, data }` as
JSON, and its `id:` is the publisher's `id` or a sequence number for the
connection:

```text
retry: 3000

id: 1
data: {"topic":"orders","data":{"orderId":"o-1","status":"shipped"}}

event: resync
data: {}

: heartbeat
```

The stream also sends two control frames, and neither reaches `onmessage`:

- A named `resync` event tells the client that events were dropped and its state
  must be reloaded.
- A `: heartbeat` comment every five seconds keeps proxies and Bun's idle timeout
  from closing a quiet stream.

Event ids are not replayed. The stream ignores `Last-Event-ID`, so reload state
after every reconnect.

Each connection buffers at most 256 events. A client that falls further behind
loses the backlog and receives one `resync` instead of letting the queue grow
without bound. A connection uses one heartbeat timer. When the client disconnects,
the connection's subscription and timer are released at once.

Every open stream on a replica also receives one `resync` when that replica's
event transport delivers again after an outage, such as a Redis restart, because
events published in the meantime never reach it. The stream itself stays open.
A transport reports this through the optional `onInterruption(listener)` of the
runtime `EventBus` contract; the memory transport cannot lose events and leaves
it out.

#### Browser helper

`$lib/events` keeps one `EventSource` per tab and reference-counts subscribers.
It reconnects with exponential backoff (one to thirty seconds, with jitter) and
closes when the last subscriber leaves. A subscriber receives
`{ resync: true, topic }` after a server `resync` and after the stream
reconnects. Subscribe from `$effect` or `onMount`, so the stream opens only in
the browser:

```svelte
<script lang="ts">
  import { subscribe } from "$lib/events";

  let progress = $state(0);

  $effect(() =>
    subscribe("job-progress", (message) => {
      if (message.resync) void reload();
      else progress = (message.data as { progress: number }).progress;
    })
  );
</script>
```

#### Upgrading from the open broadcast stream

Earlier versions let any signed-in user broadcast to every stream, and every
stream received every event. Apps that relied on that behavior must change in
these ways:

- `POST /events` now requires an administrator. Other signed-in users receive
  403 `ADMIN_REQUIRED`. Publish from server code with `EventsService` instead.
- `EventsService.publish()`, `publishAsync()`, and `publishLocal()` take
  `{ topic, audience?, data, id? }` instead of a bare payload, and
  `EventsService.subscribe()` was removed. Choose a topic for each event, and set
  an audience for anything that belongs to particular users.
- Each data event's `data` is now `{ topic, data }`. `POST /events` publishes
  `{ topic: "message", data: { message } }` instead of
  `{ type: "message", message }`. Read the payload from `data`.
- Heartbeats are SSE comments and no longer reach `onmessage` as
  `{ type: "heartbeat" }` messages.
- The stream requires a signed-in user even when the route is public in your
  access policy, so add the `auth` module or another request identity provider.
- During a rolling deploy, replicas discard transport messages in the old format.

### `events-memory` and `events-redis`

These modules implement the `EVENTS` contract consumed by `sse` and
`job-progress`. Select memory for a single process or Redis for cross-replica
delivery:

```bash
podo provider set events memory --apply
podo provider set events redis --apply
```

Every replica subscribes to one transport topic. The SSE envelope travels whole,
including its topic and audience, and each replica filters for its own streams.
`SSE_MAX_EVENT_BYTES` limits the encoded envelope, audience included, on publish
and on receipt. Delivery is at-most-once. See [`sse`](#sse) for the publishing
API.

The Redis transport keeps its handlers in the process, so `subscribe` resolves
without Redis and handlers stay registered across reconnects. The API starts
while Redis is down; the transport reconnects in the background and subscribes
its channel again on a fresh connection after every drop, because Bun keeps the
listener of a dropped connection but not its server subscription. Publishing
fails at once while it is disconnected, and after `REDIS_COMMAND_TIMEOUT_MS`
when Redis keeps the connection open without answering, which the
`POST /events` route answers with 503 `EVENTS_TRANSPORT_UNAVAILABLE`. A
connection that timed out is closed and reopened. Events published while a replica is
disconnected are not replayed to it; its open streams receive one `resync` once
it is subscribed again. Settings change events (`config.changed`) use the same
subscription, so replicas return from the settings TTL to immediate updates
when Redis returns.

### `redis`

Bun's native Redis client with `get`/`set`/`del` and `publish`/`subscribe`,
exposed as the `CACHE` implementation plus demo `/cache` endpoints. BullMQ retains
its own transitive `ioredis` connection because that is BullMQ's supported
transport.

For production, prefer an authenticated `REDIS_URL`. `REDIS_USERNAME`,
`REDIS_PASSWORD`, `REDIS_DB`, and `REDIS_TLS=true` are also supported with the
individual host and port settings. The Redis module registers a readiness check,
and rate limiting, BullMQ, SSE, and the Redis service share the same connection
configuration without logging credentials.

The API starts while Redis is down and reconnects in the background, also after
Redis restarts (see [Health probes](deployment.md#health-probes)). While the
connection is closed, commands fail at once instead of queueing, so the cache
endpoints and the rate limiter answer with an error rather than waiting. A
command that Redis does not answer within `REDIS_COMMAND_TIMEOUT_MS` (default
`1000`), for example while the server is paused, fails with
`RedisCommandTimeoutError`. Redis answers a connection's commands in order, so
the connection is then closed, which fails the commands waiting behind it, and
reopened in the background. The demo cache endpoints answer `503` with
`CACHE_UNAVAILABLE` and `Retry-After` while Redis cannot be reached. Run other
commands through `redis.command((client) => client.hget(key, field))` instead of
`redis.client` so they are bounded the same way. A write that timed out may still
be applied if the server resumes.
`RedisService.subscribe(channel, handler)` resolves without waiting for Redis:
the subscription starts once Redis is reachable and is opened again after every
reconnect on a fresh connection. Messages published while it is closed are not
delivered.

As the `CACHE` implementation, the module runs the fixed-window counter script
with `EVALSHA`, using a SHA1 computed in the process. When Redis has dropped the
script after a restart, failover, or `SCRIPT FLUSH`, the store falls back to
`EVAL`, which loads the script again. Any other Redis error reaches the caller
unchanged, so the rate limiter still answers `RATE_LIMIT_UNAVAILABLE`. A cache
write with a TTL is a single `SET key value PX ms`.

```bash
npx @podosoft/podokit add redis
bun install
docker compose -f infra/docker/docker-compose.yml up -d   # redis
bun run dev

curl -XPUT localhost:5002/cache/greeting -H 'content-type: application/json' -d '{"value":"hi","ttl":60}'
curl localhost:5002/cache/greeting   # { key, value }
```

### `cache-memory`

A bounded in-process cache with TTL, least-recently-used eviction, value size
limits, and fixed-window counters. Select it with `podo provider set cache memory
--apply`. It requires one API process and its contents intentionally disappear
when that process exits.

### `job-progress`

Live job progress streaming over the selected `jobs` and `events` providers.
The default server profile composes BullMQ, Redis events, and SSE with a separate
worker. A local profile composes the embedded database queue, memory events, and
SSE in one API process.

```bash
npx @podosoft/podokit add job-progress   # adds selected jobs/events providers and sse
bun install
docker compose -f infra/docker/docker-compose.yml up -d   # postgres + redis

bun run dev                          # terminal 1 — API
bun run --cwd apps/api dev:worker    # terminal 2 — worker

curl -N -b cookies.txt 'localhost:5002/events/stream?topics=job-progress'   # terminal 3 — watch
curl -b cookies.txt -XPOST localhost:5002/progress -H 'content-type: application/json' -d '{"steps":5}'
# the stream shows job-progress events: 20 -> 40 -> 60 -> 80 -> 100
```

`POST /progress` requires a signed-in user and records that user as the job's
owner in the job payload. Progress is published on the `job-progress` topic as
`{ jobId, progress }` with the audience `{ userIds: [ownerId] }`, so only the
user who started the job receives it. Other users' streams never carry it.

**Upgrade note:** earlier versions broadcast `{ type: "job-progress", jobId,
progress }` to every stream. Clients now read `{ jobId, progress }` from the
`data` of a `job-progress` message. Jobs enqueued before the upgrade have no
owner, so they run without publishing progress.

### `logging`

Structured request logging with [pino](https://getpino.io/): every Elysia request
is logged with a per-request **correlation id** (`x-request-id`, honored from the
inbound header and echoed back). Logs are pretty single-line records in
development and JSON when the validated `NODE_ENV` is `production`.

```bash
npx @podosoft/podokit add logging
bun install
bun run dev
curl localhost:5002/health   # watch the API log a structured "request completed" line
```

Set `LOG_LEVEL` (`debug|info|warn|error`) in `.env`. The module replaces the
startup registry's logger before the Elysia application is assembled, so startup,
request, and module logs use the same pino instance.

### `audit-log`

Audit logging built on `auth` (added automatically). Entries follow an
actor / action / target model and are stored in the `audit_logs` table. A Better
Auth plugin records sign-in, sign-up, password, session, two-factor, and admin user
actions (`auth.login`, `user.ban`, `user.role_change`, ...), each only when the
request succeeded. `auth.login` covers every sign-in method (password, username,
phone number, email code, magic link, social, passkey, and the automatic sign-in
after email verification) and names it in `metadata.method`, with the social
provider in `metadata.provider`. It also covers sign-ins through endpoints of
Better Auth plugins the application adds to its own `auth.ts`, such as
`@better-auth/electron`'s `/electron/token`, with the endpoint's path as
`metadata.method`: a request that ends with a new session it did not come with is
recorded as a sign-in, except a sign-up, an impersonation, a switch between a
browser's sessions, and a request that replaces the signed-in user's own
session. Requests that refresh their own session, such as session reads and
profile updates, bearer and API key requests included, are not. A two-factor
sign-in is recorded once, when the second factor completes it. `auth.signup` is
recorded when Better Auth stores a new user, whichever endpoint creates it (email
sign-up, a social callback, a magic link, an email code, or an application's
plugin), with `metadata.method` and, for social sign-up, `metadata.provider`. It
is recorded even when the request then fails, as a social sign-up that waits for
approval does, and a user an administrator creates is recorded as `user.create`
only. Entries name the user even when the request carries no session:
`auth.logout` names each account whose session the sign-out ended (a sign-out
without a session records nothing), password resets by link, email code, or text
message code and email verifications name the account they changed,
`user.session_revoke` names the owner of the revoked session,
`user.stop_impersonate` names the administrator, and `user.delete` and
`account.delete` name the deleted user by the email it had. Organization and team
changes are recorded as `organization.*` (`create`, `update`, `delete`, `invite`,
`invite_cancel`, `invite_accept`, `invite_reject`, `member_add`, `member_remove`,
`member_leave`, `member_role_change`) and `team.*` (`create`, `update`, `delete`,
`member_add`, `member_remove`, `member_leave`, `manager_add`, `manager_remove`). The
target is the person, the invited address, the team, or the organization, and
`metadata` holds `organizationId`, `organization`, `teamId`, `team`, `role`, and
`previousRole` as they apply. A request that changed nothing records nothing.
Nothing else is recorded automatically: application
code records its own semantic events with
`AuditService.recordRequest()` or `recordAudit()`. Admins read entries at
`/audit-logs`. An entry's `ip` is the client address the API resolved for the
request (see [client address](templates.md#client-address)), never a forwarded
header as the caller sent it.

On/off is an **admin toggle on the Settings page** (stored in the DB, applied
live — no restart). Until an admin saves it, `AUDIT_LOG_ENABLED` decides, and
with the module installed an unset or empty value means on; only `false` starts
with the log off. Every write path checks the toggle in `AuditService`, so
turning it off stops Better Auth entries and application entries alike, and the
API logs one warning at startup while it is off.

Writes are awaited by default, so a response waits for its audit INSERT. For
high-volume events that are not security relevant, `recordAuditLater()` (or
`recordRequest(..., { defer: true })`) queues the entry instead. Queued entries
are written with one multi-row INSERT every 250 ms, as soon as 100 are waiting,
and on a clean shutdown. The trade-off is durability: **entries still queued when
the API process crashes or is killed are lost**. The queue holds at most 1,000
entries; past that, new deferred entries are dropped with a warning and an
`audit.dropped` entry records how many were lost. The Better Auth hook and
`auth.*` / `user.*` actions always use the awaited path.

`GET /audit-logs` (admin only) returns one page as a JSON array, newest first.
It pages with a keyset cursor on `("createdAt", "id")`, so a deep page costs the
same as the first:

| Query | Meaning |
| --- | --- |
| `limit` | Entries per page, 1 to 100 (default 50) |
| `cursor` | The `X-Next-Cursor` value from the previous page |
| `order` | `desc` (default) or `asc` |
| `action` | Exact action code |
| `actor` | Exact actor email |
| `target` | Exact target label (the email or title the list shows) |

When more entries follow, the response carries the next page's cursor in the
`X-Next-Cursor` header (opaque base64url), and the last page has none. The
SvelteKit proxy relays the header to browser code. A cursor the API did not
issue returns `400 INVALID_CURSOR`. `GET /audit-logs/actions` lists the recorded
action codes for filter menus. The admin **Audit log** page uses both.

The page shows each action by name, with the code as quiet text below it. PodoKit's
actions are named in the `admin-dashboard` catalogues under `auditActions`, keyed by
the code with dots as underscores. Name the actions your app records the same way in
your own catalogue, `apps/web/src/lib/i18n/catalogs/app/<code>.json`, in every locale
(`{ "auditActions": { "invoice_paid": "Paid an invoice" } }`). The app catalogue
merges last, so the page finds your name before it falls back to the code; an action
nobody names shows its code.

The `IndexAuditLogFilters` migration backs these queries with
`("createdAt", "id")`, `("action", "createdAt")`, `("actorEmail", "createdAt")`,
and `("targetLabel", "createdAt")` indexes, replacing the initial single-column
`action` and `createdAt` indexes. On PostgreSQL it runs outside a transaction
and uses `CREATE INDEX CONCURRENTLY` and `DROP INDEX CONCURRENTLY`, so audit
writes continue while the indexes build. It skips indexes that already exist and
rebuilds one left invalid by an interrupted build. SQLite uses plain statements.
PostgreSQL migrations therefore run one transaction per migration
(`migrationsTransactionMode: "each"`).

Entries are kept forever by default. Set `AUDIT_LOG_RETENTION_DAYS` to a whole
number of days to delete older entries: when the API starts, and then about once
an hour, each API process deletes entries older than the cutoff in batches of
1,000 rows per statement until none are left, and records an `audit.pruned`
entry with the count and cutoff. Unset or `0` turns pruning off; a negative or
non-integer value stops the API at startup. **Leave it unset unless a written
retention policy requires deletion**: many compliance regimes require audit
trails to be kept for a minimum period, and pruned entries cannot be recovered.

```bash
npx @podosoft/podokit add audit-log   # also adds auth
bun install
docker compose -f infra/docker/docker-compose.yml up -d
bun run --cwd apps/api migrate:all   # creates auth and audit tables
bun run dev

# sign in as an admin (ADMIN_EMAILS), then read the trail
curl -c cookies.txt -XPOST localhost:5002/api/auth/sign-in/email \
  -H 'content-type: application/json' -d '{"email":"admin@example.com","password":"<password>"}'
curl -b cookies.txt localhost:5002/audit-logs   # [{ action:"auth.login", actorEmail:"admin@example.com", ... }]
```

### `rate-limit`

Rate limiting with a native Elysia request guard backed by the selected `CACHE`
provider, with `auth` and `api-key-auth` added automatically. Counters
are selected by a validated `X-API-Key` first, then the signed-in user (or the
session, until the API has resolved it), then the client address the API resolves
behind its trusted proxies (see [client address](templates.md#client-address)).
Every identity is domain-separated and SHA-256 hashed before it becomes a
provider key. The limit holds across API replicas with Redis; memory counters
require one API process.

A session is recognized from the Better Auth session cookie (including its
`__Secure-` form) or a signed `Authorization: Bearer` value by verifying its HMAC
signature with `BETTER_AUTH_SECRET`. The limiter does not read the session from the
database itself, so choosing a counter adds no query to the request. Instead, each
API process remembers the user of every session that authentication resolves
while handling a request, such as for a route that requires a session, until the
session expires (at most 10,000 sessions, oldest first). As a result:

- Limits apply **per user**: a user signed in on a laptop and a phone, from
  different addresses, or through different API replicas draws from one counter,
  and another user has their own.
- A session counts under its own counter until the API process first resolves it,
  so the first request of a new session, or its first request on another API
  process or after a restart, may count separately. With `auth` registered before
  `rate-limit`, as `podo add` orders them, a route that requires a session resolves
  it before the limiter runs, so even that request counts under the user. Better
  Auth's own routes, such as `/api/auth/get-session`, do not resolve sessions this
  way.
- A cookie or bearer value without a valid signature is counted with the client
  address, so forged values never receive a fresh counter.
- Signing out, revoking a session, or banning a user still takes effect on the next
  request, because authentication itself still checks the session in the
  database. The remembered user only selects a counter and is not removed when a
  session is revoked; it expires with the session.
- Without `BETTER_AUTH_SECRET` (for example, an app without `auth`), every request
  without a validated API key is counted by client address.
- A personal API key of the `auth` module (`pdk_…`) is not a static key, so its
  requests are counted by client address.

Better Auth's own per-address limits on sign-in, sign-up, and password endpoints
still apply in production, so creating new sessions remains limited by address.
The liveness and readiness endpoints (`GET /health` and `GET /health/ready`) are
excluded so orchestrator probes cannot consume the application request quota.

```bash
npx @podosoft/podokit add rate-limit   # also adds the selected cache, auth, and api-key-auth
bun install
docker compose -f infra/docker/docker-compose.yml up -d
bun run dev
# with RATE_LIMIT_MAX low, repeated requests return 429 once the window is exceeded
```

General requests default to 300 per 60 seconds, authentication mutations to 20
per 60 seconds, and read-only session and public site-settings checks to 1000 per
60 seconds.
Configure these with `RATE_LIMIT_*`. Requests are attributed to a client address
by the API core's `TRUSTED_PROXY_HOPS` and `TRUSTED_PROXY_HEADER`, the same
settings that audit entries and Better Auth sessions use; see
[client address](templates.md#client-address).
Set a distinct `RATE_LIMIT_KEY_PREFIX` for deployments that share the same Redis
database so their counters remain isolated. The default is
`podokit:rate-limit`.

Exceeded limits return HTTP 429 with `RATE_LIMIT_EXCEEDED` and `Retry-After`.
Cache errors or the bounded storage timeout return HTTP 503 with
`RATE_LIMIT_UNAVAILABLE`, also with `Retry-After`. Applications with another
validated machine-key source can wrap or replace the rate-limit guard from the
owned `app.extensions.ts` file. Register application services in
`configureServices()` and append application Elysia plugins to
`extensionModules`.

Keep the managed `rateLimitModule` registered once. Application-specific identity
code must validate the credential before producing a stable internal identifier.

Every counted response carries `RateLimit-Limit` and `RateLimit-Remaining` for
the budget it was counted in. The module's `tests/api/rate-limit.api.spec.ts`
reads the limits from those headers, so it checks whatever limits the stack runs
with, and a check that compares counts across several requests starts over when
a short `RATE_LIMIT_TTL` window ends in between. When Playwright's environment
sets `RATE_LIMIT_MAX`, `RATE_LIMIT_AUTH_MAX`, or `RATE_LIMIT_RUNTIME_MAX`, the
spec also expects the stack to use that value. It sends one request more than
the general limit, and it skips the test that reads sessions past the
authentication limit while that limit is not below the runtime one. Both tests
time their first 50 requests and skip, with the pace and the time they would
need, when the rest would take more than half of the time the test has left,
so raised local limits such as `RATE_LIMIT_MAX=6000` skip them instead of
failing on the test timeout. Set `E2E_SKIP_RATE_LIMIT=true` to skip the file,
for example in a run that should not spend those requests at all.

#### Route profiles

Routes can have a budget of their own, or be exempt, through the
`RATE_LIMIT_ROUTES` registry (from `@podosoft/podokit-runtime`, also re-exported
by `rate-limit.module.ts`). A chunked upload, for example, sends many small
requests that should not use up the general budget:

```ts
import { RATE_LIMIT_ROUTES } from "@podosoft/podokit-runtime";

// In a module's plugin factory, or in configureServices() in app.extensions.ts:
services.tryResolve(RATE_LIMIT_ROUTES)?.register({
  method: "PUT", // optional; every method when omitted
  pathPrefix: "/uploads",
  profile: { name: "uploads", limit: 3000, ttlSeconds: 60 }, // or "exempt"
});
```

- `pathPrefix` matches that path and the paths below it by whole segments
  (`/uploads` covers `/uploads/1/parts/2`, not `/uploads-old`), and a `:name`
  segment matches exactly one non-empty segment (`/hosts/:hostId/file-transfers`
  covers `/hosts/h1/file-transfers/t1`, not `/hosts/file-transfers`). Use the
  path the API receives: `/uploads`, not the `/api/uploads` the browser calls
  through the web proxy. Better Auth routes keep `/api/auth`. Wildcards such as
  `*`, `.` or `..` segments, and malformed parameter names are rejected when the
  route is registered.
- The most specific route wins: the prefix with more segments; at equal length,
  the first segment from the left where one route has a literal and the other a
  parameter decides for the literal; then a route with a method over one
  without; then the latest registration. The web proxy's own lists use the same
  [path rules](templates.md#proxy-path-rules).
- `name` (1-64 letters, digits, `_`, or `-`) names the counter. Routes that
  share a name share one budget and must give the same `limit` and
  `ttlSeconds`; `ttlSeconds` defaults to `RATE_LIMIT_TTL`. Counters are per
  caller, keyed by API key, session, or client address like the general budget.
- `"exempt"` skips request limiting for the route. Prefer a generous budget,
  because an exempt route has no protection against a runaway client.
- Resolve the registry with `tryResolve`, so the module still works without
  `rate-limit`. Register from the module's `plugin` factory, or later: a
  module's `configure` can run before the rate-limit module registers the
  registry. Applications register from `configureServices()`, which runs after
  every module is configured.

The built-in budgets are registered the same way: general at `/`, auth at
`/api/auth`, and the runtime budget for `GET /api/auth/get-session`,
`GET /site/settings`, and `GET /account/capabilities` (the reads behind every
server-rendered page), with `GET /api/auth/admin` on the general budget. A
module's longer prefix inside `/api/auth` therefore takes precedence over the
auth budget, and registering `/api/auth` itself replaces it. The names
`general`, `auth`, and `runtime` keep their configured limits. `GET /health`,
`GET /health/ready`, and the API documentation are never counted, whatever is
registered. Applications that waited out `Retry-After` between upload chunks
can give the upload routes their own budget instead.

Each server-rendered page costs three runtime requests (the session, the site
settings, and the account capabilities), counted per signed-in user, or per
visitor address for an anonymous visitor; a request the web app only proxies
to `/api` costs none. With the default `RATE_LIMIT_RUNTIME_MAX=1000` per minute a
person can open about 330 pages a minute. Past that, the page answers `429` with
the wait the API gave, not `503`.

Better Auth also limits its own routes, in production only, per client address
and path: 100 requests per 10 seconds, and 3 per 10 seconds for sign-in,
sign-up, and password or email changes (3 per 60 seconds for reset and
verification emails). Those rules stay. The generated `auth.ts` leaves
`/get-session` out of that limiter (`rateLimit.customRules`), so the session read
behind every page is counted once, per user, by the runtime budget, and people
behind one address do not share 100 page loads per 10 seconds. Better Auth
answers its 429 with `X-Retry-After`; the page passes either header on as
`Retry-After`.

### `turnstile`

A [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) human
check for public forms, such as a contact form or comments, where a bot would
otherwise post freely. The API verifies the widget's token with Cloudflare, a
Svelte component renders the widget, and a Playwright helper stands in for
Cloudflare in e2e tests. Without keys the check is off, so development and tests
work without a Cloudflare account.

```bash
npx @podosoft/podokit add turnstile
```

Guard the route that receives the form. `requireHuman()` throws an
`AppException` with the code `HUMAN_CHECK_FAILED` and HTTP 403 unless the token
passes:

```ts
import { t } from "elysia";
import { clientAddressOf } from "../core/client-address"; // paths relative to your file
import { requireHuman } from "../turnstile/turnstile";

app.post(
  "/contact",
  async ({ body, request }) => {
    await requireHuman({
      token: body.turnstileToken,
      remoteIp: clientAddressOf(request.headers),
      expectedAction: "contact", // only when the widget sets action="contact"
    });
    // ... handle the message
  },
  { body: t.Object({ message: t.String(), turnstileToken: t.Optional(t.String({ maxLength: 2048 })) }) },
);
```

Render the widget in the form above the submit button, send its token, and reset
it after a failed submit, because Cloudflare accepts a token once:

```svelte
<script lang="ts">
  import Turnstile from "#lib/components/turnstile.svelte";

  let token = $state("");
  let status = $state<"disabled" | "loading" | "ready" | "verified" | "expired" | "error" | "unavailable">();
  let widget: Turnstile | undefined = $state();
  // On a failed submit: widget?.reset();
</script>

<Turnstile bind:token bind:status bind:this={widget} action="contact" />
```

- **API** (`apps/api/src/turnstile/turnstile.ts`): `verifyTurnstile(input, options?)`
  returns `{ success: true, skipped, hostname?, action? }` or
  `{ success: false, errorCodes }` and never throws for a failed check;
  `requireHuman(input, options?)` throws on failure; `turnstileConfigured(env?)`
  tells whether `TURNSTILE_SECRET_KEY` is set. `input` is
  `{ token, remoteIp?, expectedAction?, idempotencyKey? }` and `options`
  `{ secretKey?, timeoutMs?, fetch?, verifyUrl? }`. Without a secret key the
  check succeeds with `skipped: true`, and the API logs one warning per process.
  An empty token fails with `missing-input-response` and one longer than 2048
  characters with `invalid-input-response`, both without a request. Otherwise
  the API posts the secret, the token, and the optional `remoteip` and
  `idempotency_key` to Cloudflare's siteverify endpoint as a form. A request
  slower than `TURNSTILE_VERIFY_TIMEOUT_MS` (default 5000) fails with `timeout`,
  a non-2xx or non-JSON answer with `siteverify-unavailable`, a rejected token
  with Cloudflare's `error-codes` (for example `timeout-or-duplicate` for a
  reused token), and a token for another `expectedAction` with
  `action-mismatch`. An answer without an action, which Cloudflare's test secret
  keys give, passes the action check. Configuration errors, timeouts, and an
  unavailable Cloudflare are logged with their codes; the token and secret never
  are.
- **Widget** (`apps/web/src/lib/components/turnstile.svelte`): props `siteKey`
  (default `PUBLIC_TURNSTILE_SITE_KEY`), bindable `token` and `status`, `action`,
  `language` (default `auto`), `theme` (`auto`, `light`, or `dark`), and `class`;
  `reset()` through `bind:this` runs the check again and clears the token. It
  loads `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit`
  once per page and removes its widget when it is destroyed. `status` is
  `disabled` without a site key, when nothing renders and no script loads,
  `loading` while the script loads, `ready` once the widget shows, `verified`
  with a token, `expired` and `error` with the token cleared, and `unavailable`
  when the script cannot load. The component shows no text: render your own
  localized message for `error`, `expired`, and `unavailable`. The wrapper
  element carries `data-testid="turnstile"` and `data-status`. Bind `token` to a
  string state, such as `$state("")`.
- **Configuration:** `podo add` appends `TURNSTILE_SECRET_KEY`,
  `PUBLIC_TURNSTILE_SITE_KEY`, and `TURNSTILE_VERIFY_TIMEOUT_MS` to
  `.env.example` and declares `PUBLIC_TURNSTILE_SITE_KEY` in the owned
  `apps/web/src/env.ts` (see [Environment variables](templates.md#environment-variables)),
  so the web server reads it when it starts and sends it to the browser.
  `podo dev` reads `.env.docker`: add both keys there and run `podo dev watch`
  again so Compose recreates the containers. Processes started on the host read
  the `.env` of their own app directory (`apps/web/.env`, `apps/api/.env`), not
  the project root's. In a deployment profile, put
  `PUBLIC_TURNSTILE_SITE_KEY` in `runtimeConfig`, which the web, API, and worker
  receive, and `TURNSTILE_SECRET_KEY` in the API secret.
- **Test keys:** Cloudflare's [test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/)
  work on any host, `localhost` included. Site key `1x00000000000000000000AA`
  always passes and `2x00000000000000000000AB` always fails; secret key
  `1x0000000000000000000000000000000AA` always passes,
  `2x0000000000000000000000000000000AA` always fails, and
  `3x0000000000000000000000000000000AA` answers that the token was already
  spent. Test secret keys accept only the dummy token `XXXX.DUMMY.TOKEN.XXXX`,
  which test site keys produce, and production secret keys reject it, so pair a
  test site key with a test secret key.
- **e2e tests:** `tests/helpers/turnstile.ts` serves a stand-in for Cloudflare's
  script, so specs need neither the internet nor real keys. Call it before the
  page loads:

  ```ts
  import { expireTurnstile, mockTurnstile, turnstileWidgets, TURNSTILE_DUMMY_TOKEN } from "../helpers/turnstile";

  await mockTurnstile(page); // passes with TURNSTILE_DUMMY_TOKEN
  await mockTurnstile(page, { token: "custom" }); // or { fail: true }, { unavailable: true }
  await page.goto("/contact");
  await expect(page.getByTestId("turnstile")).toHaveAttribute("data-status", "verified");
  await expireTurnstile(page); // status "expired"
  expect(await turnstileWidgets(page)).toEqual([
    { sitekey: "1x00000000000000000000AA", action: "contact", response: null },
  ]);
  ```

  The widget renders only with a site key, so start the web server under test
  with `PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA`, and the API with
  `TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA` to accept the dummy
  token, or without a secret to skip the check.

### `api-key-auth`

API-key authentication for **machine/service clients** (`X-API-Key`), separate
from user sessions. The module registers an `api-key` access policy and validates
the header with `ApiKeyVerifier`; routes using that policy bypass the user-session
guard and require a valid machine key. Requires `auth` (auto-added).

```bash
npx @podosoft/podokit add api-key-auth   # also adds auth
# set API_KEYS=key1,key2 in .env, then:
curl -H 'x-api-key: key1' localhost:5002/machine/ping   # { ok: true, via: "api-key" }
```

Protect your own machine routes by registering their method/path with
`ACCESS_POLICY` as `api-key`, then call `requireApiKey()` in the route. The
exported `ApiKeyVerifier` hashes the configured allowlist and supplied key with
SHA-256 before using a fixed-length, constant-time comparison.

> **`api-key-auth` vs. personal API keys.** These solve different problems — pick by
> who holds the key:
>
> | | `api-key-auth` module | Personal API keys (auth feature) |
> |---|---|---|
> | Holder | Your own machines/services | End users |
> | Source of keys | Static allowlist in `API_KEYS` (env) | Users mint them in the account UI |
> | Storage | None (env only) | Database, per user, with a tier and scopes |
> | Use it to | Protect routes registered as `api-key` | Let users and their tools act on their own account |
>
> The personal keys are part of the `auth` module (toggle on the admin Settings page,
> manage under Account → API keys) and authenticate as the issuing user within their
> tier; see [Personal API keys](#auth). They start with `pdk_`, which is how the auth
> module tells them apart: other `X-API-Key` values are left to this module. Use both
> together when you have both service-to-service traffic and user-facing API access.

### `admin-dashboard`

A ready-made admin dashboard on top of `auth` (added automatically): login /
signup / forgot- & reset-password pages, a shadcn-svelte **sidebar shell**, and
**user + session management** through the better-auth admin plugin. The generated
`admin:bootstrap` command creates the initial verified, approved administrator
from an email listed in `ADMIN_EMAILS`, or verifies the same account safely when
rerun. All API access goes through the typed ApiClient; routes are guarded
server-side.

The generated `routes/(admin)` group and
`#lib/components/admin-sidebar.svelte` form the admin-only console shell for
`/admin/*`; its parent loader rejects non-admin users. The separate
`routes/(app)` group keeps the shared backend and two-factor checks but adds no
visual shell, so applications can place signed-in product pages there. A
different protected group must call
`requireBackendAvailable(locals)` before authentication redirects.

Every page except the sign-in flow, `/`, and the pages modules register requires
a session, and answers 503 while the API or site settings are unavailable. List
your own public pages, such as marketing or legal pages and `robots.txt`, in
`APP_PUBLIC_PATHS` in `apps/web/src/lib/server/public-paths.ts`. A prefix covers
its subpaths. The file is application-owned: `podo add` and `podo update` create
it once, empty, and never overwrite it, and the managed `guards.ts` includes the
list. Give those pages' loaders a fallback for when the API is down.

`hooks.server.ts` loads the site settings and the session before SvelteKit
answers a page, a `__data.json` request, a form action, a remote function, or
its 404 page, because each of them can render a layout or read the signed-in
user. It skips both API calls for the `/api` proxy, for a missing subresource
(a `Sec-Fetch-Dest` such as `image` or `script` that SvelteKit answers with a
plain 404), and while prerendering. Files in `static/` and prerendered pages
never reach the hook. When a `+server.ts` endpoint serves files or feeds, for
example documentation under `/docs`, add its prefix to `APP_ASSET_PATHS` in the
application-owned `apps/web/src/lib/server/asset-paths.ts`. Requests under a
listed prefix then skip both calls and see an anonymous `locals.user`, unless
they ask for a page: a navigation that accepts HTML, a page data request, or a
form action still loads the full context, so a page under that prefix keeps its
sign-in and maintenance checks. Do not list an endpoint that reads
`locals.user`. `podo add` and `podo update` create the file once, empty, and
never overwrite it.

Server loads read `/account/capabilities` through `getCapabilities(event)` from
the managed `#lib/server/capabilities.js`. It fetches once per request, for a
full render or a `__data.json` navigation, and every layout and page load of
that request shares the response. The response includes the `require2fa`
policy, so the two-factor enrolment redirect needs no separate request.

```bash
npx @podosoft/podokit add admin-dashboard   # also adds auth
bun install
docker compose -f infra/docker/docker-compose.yml up -d
# Set ADMIN_EMAILS in the deployment environment, then build and migrate.
bun run build
bun run --cwd apps/api migrate:all

# Inject these only for the bootstrap command; do not save the password in Git
# or a long-lived deployment secret.
export ADMIN_BOOTSTRAP_EMAIL="admin@example.com"
IFS= read -r -s ADMIN_BOOTSTRAP_PASSWORD && export ADMIN_BOOTSTRAP_PASSWORD
bun run --cwd apps/api admin:bootstrap --dry-run
bun run --cwd apps/api admin:bootstrap
unset ADMIN_BOOTSTRAP_PASSWORD
```

`ADMIN_BOOTSTRAP_EMAIL` must be present in `ADMIN_EMAILS`. New accounts are
created with `role=admin`, `emailVerified=true`, and `signupApproved=true`.

`ADMIN_EMAILS` makes an administrator only of an account that has proven its
address: one that `admin:bootstrap` or an administrator creates, or one that a
sign-in creates with a verified address (a social provider that reports the
email verified, a magic link, or an email code). The API refuses any other new
account with a listed address, such as an email and password sign-up, with
`PUBLIC_SIGNUP_DISABLED`, so nobody can register an administrator's address
before its owner. While sign-up approval or mandatory email verification is on,
Better Auth answers that refusal like any other sign-up, so the response does not
reveal the address. With `NODE_ENV=production` the API refuses to start when
`ADMIN_EMAILS` lists an entry that is not an address or that is on a name
reserved for documentation, which receives no mail (`example.com`,
`example.net`, `example.org` and their subdomains, and the `.example`, `.test`,
`.invalid`, and `.localhost` names), and `podo deploy doctor` fails on such an
entry before a rollout.
Existing accounts are never modified: the command succeeds only when the stored
role, flags, and password already match. Use `--check-only` for a read-only
deployment check. It works with PostgreSQL and SQLite. With
`NODE_ENV=production` it loads the bundled `dist/bootstrap-admin-runtime.js`
from the API build, as in the container image; otherwise it runs the source. Run bootstrap before enabling mandatory email verification or
other runtime authentication settings. The generated
`.claude/skills/podokit-configure-auth` skill covers secret-safe bootstrap plus
OAuth, SMTP, and sign-up approval configuration.

- **/admin** — overview.
- **/admin/users** (admin only) — list, filter & search users, approve pending registrations, ban/unban, set role, revoke sessions, create/delete.
- **/admin/sessions** (admin only) — active sessions across all users, newest first, searchable by user email or name (revoke one session or all of a user's sessions).
- **/admin/organizations** (admin only) — organizations, members, and invitations, plus teams while the **Teams** setting is on.
- **/admin/audit** (admin only) — the audit log of security-relevant actions.
- **/admin/settings** (admin only) — enable/disable sign-in methods and configure OAuth providers, SMTP, sign-up approval, automatic logout, and other server toggles at runtime (see below), plus the **Appearance** tab for the runtime theme (see "Appearance").
- **/account** — the signed-in user's profile and profile image, password, 2FA, passkeys, API keys, and sessions without the admin shell. While an administrator impersonates the user, the managed `AccountPage` shows a banner with the way back to the administrator session.
- **/teams** and **/teams/[id]** — the teams the signed-in user is in or manages, and one team's members, while the **Teams** setting is on (404 otherwise). Not an admin page: team managers add and remove members here, and anyone can leave a team.
- **/admin/account** — the same account controls inside the admin shell, retained for existing links and applications.

Every page render loads the public site settings and the session in parallel.
`GET /site/settings` reads all `site.*` rows, favicon fields included, in one
query and serves them from a 3-second in-process snapshot. A save clears the
snapshot on the replica that handled it, so the next read there is current;
other replicas show the change, including maintenance mode, within 3 seconds.

`GET /site/favicon` streams the uploaded icon from object storage. Pages link it
as `/api/site/favicon?v=<faviconVersion>`, and each upload changes the version.
When `v` equals the current version from the settings snapshot, the response
carries `cache-control: public, max-age=31536000, immutable`. Any other URL,
including one without `v`, gets `no-cache` with an `ETag`, so the browser
revalidates and receives `304` while the icon is unchanged.

#### Search indexing

Admin, account, teams, authentication, maintenance, and API routes send
`X-Robots-Tag: noindex, nofollow` by default. This keeps generated applications'
private and transitional screens out of search results without relying on
`robots.txt`. Add the application's own private areas to `APP_NON_INDEXABLE_PATHS`
in the application-owned `apps/web/src/lib/server/non-indexable-paths.ts`
instead of editing the managed `search-indexing.ts`:

```ts
export const APP_NON_INDEXABLE_PATHS: readonly string[] = ["/", "/projects"];
```

A listed path also covers its subpaths; `"/"` covers only the landing page.
Public-site canonical URLs, sitemaps, robots rules, social metadata,
and structured data remain application-owned because their content and production
domain are specific to each application.

#### Request hook

The managed `hooks.server.ts` runs the
[cross-site form check](templates.md#cross-site-form-check), loads the runtime
context, and then calls `appHandle` from the application-owned
`apps/web/src/lib/server/app-hooks.ts` for every request the check lets through.
When it runs, `event.locals` already holds the site settings, the
signed-in user, the session, and the locale, and the response it returns still
gets the document language and the search-indexing header. Change `event.locals`,
add headers, or answer a request there instead of editing `hooks.server.ts`:

```ts
import type { Handle } from "@sveltejs/kit/hooks";

export const appHandle: Handle = async ({ event, resolve }) => {
  if (process.env.SINGLE_USER === "true" && !event.locals.user) {
    event.locals.user = { id: "local", email: "local@localhost", name: "Local user", role: "admin" };
  }
  const response = await resolve(event);
  response.headers.set("x-frame-options", "DENY");
  return response;
};
```

Combine several handles with `sequence` from `@sveltejs/kit/hooks`. A page
request that the availability check answers with 503 ends before `appHandle`
runs. Sign-in redirects happen later, in the layout loads, and see the user that
`appHandle` set.

Use the managed `#lib/components/account-menu.svelte` in a public header to show
a sign-in action to guests and an avatar menu to signed-in users. The avatar menu
links to `/account`, to `/teams` while the **Teams** setting is on, and to the admin
dashboard only for administrators.
For a product-shell footer outside `Sidebar.Provider`, use
`<AccountMenu {user} variant="identity" side="top" />` to show the avatar, name,
and email with the same account and sign-out actions. The managed
`sidebar-user-menu.svelte` renders as a sidebar menu item inside a
`Sidebar.Provider` and as that `AccountMenu` outside one, so a shell can use
either component.
The module injects this menu into the starter landing page. The default blog
route layout also renders it, so signed-in identity and account actions remain
available outside the admin shell.
The sign-in link carries the current same-site page as a validated return target;
successful login and public-page logout return there instead of forcing `/admin`.
Direct login and admin-sidebar logout fall back to `/`.

#### Users and sessions lists

Both admin lists page on the server, so their cost does not grow with the number
of accounts.

- **Users** come from `GET /admin/users`, an admin-only endpoint that applies
  every filter in one query:

  ```text
  GET /admin/users?limit=15&offset=0&sortBy=createdAt&sortDirection=desc
                  &search=ada&searchField=email&role=admin&status=active
  -> { "items": [{ "id", "name", "email", "role", "emailVerified",
                   "signupApproved", "banned", "banReason", "banExpires",
                   "createdAt" }],
       "total": 42 }
  ```

  `limit` defaults to 15 (at most 100) and `offset` pages through the result.
  `sortBy` is `createdAt` (default, newest first), `name`, `email`, or `role`,
  with the id as a tiebreaker. `search` matches `searchField` (`email` by
  default, or `name`) case-insensitively. `role` matches one role of a user's
  comma-separated role list. `status` is `active` (approved and not banned),
  `pending` (awaiting sign-up approval), or `banned`. The Role and Status filters
  combine. Better Auth `listUsers` accepts only one filter, which is why the list
  no longer uses it. Creating, updating, banning, removing, and impersonating
  users still go through the Better Auth admin endpoints, so its permission
  checks and the audit hooks apply.
- **Sessions** come from `GET /admin/sessions`, an admin-only endpoint that
  joins sessions to their users and returns only active sessions, newest first:

  ```text
  GET /admin/sessions?limit=20&search=ada&cursor=<nextCursor>&userId=<id>
  -> { "items": [{ "id", "userId", "userEmail", "userName", "ipAddress",
                   "userAgent", "impersonatedBy", "createdAt", "expiresAt" }],
       "nextCursor": "<opaque>" | null, "total": 42 }
  ```

  `limit` defaults to 20 (at most 100). `search` matches the user's email or name
  case-insensitively. Paging is keyset-based on (`createdAt`, `id`), so pass
  `nextCursor` back to read the next page; a cursor the server did not issue
  returns `400 ADMIN_SESSION_CURSOR_INVALID`. The `IndexSessionCreatedAt`
  migration indexes `session ("createdAt", "id")` for this order, concurrently
  on PostgreSQL like the audit filter indexes. Session tokens are never returned.
  `DELETE /admin/sessions/{id}` looks up the token on the server and revokes it
  through Better Auth `revokeUserSession`, so the admin permission check and the
  audit hook (`user.session_revoke`) still apply. It returns `204`, or
  `404 ADMIN_SESSION_NOT_FOUND`.
  The manage dialog on `/admin/users` uses the same endpoint with `userId`.
- **Your own sessions** on the account page come from `GET /account/sessions`,
  which any signed-in user may call for their own sessions:

  ```text
  GET /account/sessions?limit=20&cursor=<nextCursor>
  -> { "current": { "id", "ipAddress", "userAgent", "createdAt", "expiresAt" } | null,
       "items": [ ...the other sessions, newest first... ],
       "nextCursor": "<opaque>" | null, "total": 151 }
  ```

  `current` is the session making the request, on every page, and `total`
  counts it with the others; paging and `limit` work as for `/admin/sessions`.
  Better Auth's `GET /api/auth/list-sessions` returns at most 100 sessions, in
  no set order, so a user with more might not see their current one there. The list
  keeps Better Auth's freshness rule: a session older than `session.freshAge` (24
  hours by default) gets `403 SESSION_NOT_FRESH`. Tokens are never returned.
  `DELETE /account/sessions/{id}` revokes one of the caller's sessions through
  Better Auth `revokeSession`, so the audit hook (`session.revoke`) still applies,
  and answers `204` or `404 ACCOUNT_SESSION_NOT_FOUND`, also for another user's
  session. "Sign out other sessions" calls `POST /api/auth/revoke-other-sessions`,
  which revokes every other session (see the `auth` module).

Every page, sort, or search of either list is one request to an `/admin/*`
endpoint, and the `rate-limit` module counts those against the general budget.
It also counts Better Auth admin reads (`GET /api/auth/admin/*`, which the
dashboard overview and the organizations page use) against the general budget;
admin writes and other authentication routes keep the stricter authentication
budget.

The `+page.svelte` files of `/admin/users` and `/admin/sessions` are
application-owned, so `podo update` does not replace them in an existing app.
Their logic lives in the managed `#lib/admin/users.ts` and
`#lib/admin/sessions.ts`; compare your pages with the template to adopt server
paging. A users page from 1.2 keeps working: it still calls Better Auth
`listUsers` through the deprecated `listUsersQuery` and `keepLatestFilter`
helpers. Switch it to `adminUsersQuery` and `listAdminUsers` to combine the
filters and get the *Active* status.

#### Profile images

Signed-in users can upload, replace, or remove their own image from `/account` or
`/admin/account`. The account screen displays the server-enforced policy before
selection: **PNG, JPEG, or WebP; at most 2 MB; width and height at most 2048 px**.
Images keep their original bytes and aspect ratio; the shared avatar component
renders them with a circular center crop.

The module stores image objects through the selected object-storage provider and keeps
the resulting versioned path in better-auth's `user.image`. The bucket stays
private; `GET /api/profile-images/:fileName` streams the UUID path from storage
with `etag`, `last-modified`, and immutable cache headers, and answers a
matching `If-None-Match` with `304`. The response carries `content-length`,
because both storage providers and the web proxy read images of at most 2 MiB
into memory first. A
missing image returns 404; a storage failure is reported as a server error rather
than a missing image. Replacing, removing, or self-deleting the account removes
managed objects on a best-effort basis. Existing external/social avatar URLs are
never deleted.

The generated web container and Kubernetes config set
`BODY_SIZE_LIMIT=3M`. This leaves room for multipart framing while the API
continues to enforce the 2 MiB file limit and return stable validation codes.
Set the same value when running the built web server outside the generated
deployment files. It is the ceiling for every web route; see
[request body limits](templates.md#request-body-limits) before raising it for a
larger upload.

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/api/account/profile-image` | Upload or replace the current user's image (`multipart/form-data`, field `file`). |
| `DELETE` | `/api/account/profile-image` | Remove the current user's image. |
| `GET` | `/api/profile-images/:fileName` | Read a stored profile image; public because avatars may appear on public content. |

Use `PROFILE_IMAGE_POLICY` and `ProfileImageResponse` from
`@podosoft/podokit-api-client` when building a custom account screen. Branch on
the exported `PROFILE_IMAGE_*` error codes rather than backend messages.

Users & the runtime Settings page:

| Users | Settings — social login (runtime, no restart) |
| --- | --- |
| ![Admin users](images/admin-users.png) | ![Admin settings — social login](images/admin-settings-social.png) |
- Password reset link is logged to the API console in dev; wire a real mailer via `emailAndPassword.sendResetPassword` for production.
- **i18n**: all pages are localized (English fallback + Korean); a language switch sits on the login screen and in the dashboard header. JSON catalogs are split by module and locale, and the site default is selected in **Settings → General**. Each person can choose a preferred language on the account page (`PUT /account/locale`); signed in, pages render in it from the first page after sign-in, and the language switch saves it. See [Localization](localization.md) for the order and to add languages with `podo locale`.

#### Appearance (runtime theme)

The **Settings → Appearance** tab themes the whole app (public site + admin) at
runtime — no rebuild, no DB migration (settings live in the existing
`app_setting` store):

- **Preset** — six visual choices (Default, Neutral, Slate, Blue, Green, Violet)
  stay visible; **Show more themes** reveals the complete 21-preset catalog in
  `apps/web/src/lib/site/themes.ts`. Existing preset keys remain stable. `Default`
  emits nothing, so the app's own `app.css` tokens show through.
- **Quick settings** — brand color (`brandColor` → `--primary`/`--ring`) and five
  practical corner styles (`--radius`).
- **Fine-tune colors** — optional per-token overrides for light/dark independently.
  The larger app-shell preview shows pending changes without changing the app;
  **Save changes** applies them globally and **Restore defaults** clears them.
- **How it applies** — `apps/web/src/lib/site/apply-theme.ts` merges
  `preset ⊕ overrides ⊕ brandColor ⊕ radius`, expands the 9 editable tokens
  (`background card foreground mutedForeground border secondary accent primary
  primaryForeground`) into ~25 CSS variables (including the `--sidebar*` set),
  and injects a mode-scoped `<style id="podokit-theme">`
  (`:root:not(.dark)` / `:root.dark`) from the managed
  `#lib/components/site-runtime.svelte`. The application-owned root layout keeps
  this stable runtime slot while public route content remains untouched. Clearing
  the theme removes the stylesheet so `app.css` defaults win.
- **Validation** — the site-settings Elysia plugin whitelists `themePreset`
  (name regex), `themeRadius` (0–4 rem) and `themeOverrides` (known token keys +
  hex values only) to prevent CSS injection.
- **App-owned tokens** — only the 9 base tokens are themeable. Tokens an app
  defines on top of the template (e.g. a custom accent like a `--technical`
  green) are untouched by presets; keep UI that uses them legible under any
  preset, or restyle them in the app's own `app.css`.
- Ships with Playwright coverage: `tests/ui/appearance.ui.spec.ts` +
  `tests/api/site-settings.api.spec.ts`.

#### Roles and permissions (access control)

Roles and their permissions are defined in `apps/api/src/auth/permissions.ts` and
wired into the admin plugin. Out of the box there are three roles — `admin`
(full control), `moderator` (manage the example `content` resource), and `user`
(read content) — and the assignable names are surfaced to the UI through
`/account/capabilities`, so the Users page role picker stays in sync with the server.

Extend it by adding resources/actions to the `statement` and granting them to roles:

```ts
// apps/api/src/auth/permissions.ts
export const statement = { ...defaultStatements, invoice: ["read", "issue", "void"] } as const;
export const roles = {
  admin: ac.newRole({ ...adminAc.statements, content: ["read","create","update","delete"], invoice: ["read","issue","void"] }),
  moderator: ac.newRole({ content: ["read","create","update","delete"], invoice: ["read"] }),
  user: ac.newRole({ ...userAc.statements, content: ["read"] }),
};
```

Guard your own routes by permission instead of by role — the server is authoritative:

```ts
const { success } = await auth.api.userHasPermission({
  body: { userId: session.user.id, permissions: { invoice: ["issue"] } },
});
if (!success) throw new AppException("PERMISSION_DENIED", "Permission denied.", 403);
```

#### Enterprise: OIDC provider & SSO

**Be an identity provider (OIDC/OAuth2).** Turn on *OIDC provider* in Settings and this
app issues tokens to registered clients — other apps can "Sign in with this app". It's
built on `@better-auth/oauth-provider` and signs id_tokens with the `jwt` plugin's keys
(exposed at the discovery `jwks_uri`). Discovery is at
`GET /api/auth/.well-known/openid-configuration` and
`GET /api/auth/.well-known/oauth-authorization-server`. While the provider is off,
the discovery documents and every `/api/auth/oauth2/*` endpoint answer 404; the
`jwt` plugin's `/api/auth/jwks` and `/api/auth/token` stay available.
Session reads do not attach a `set-auth-jwt` header, so they never pay for a JWT
signature. A client that needs a JWT for the signed-in session requests one from
`GET /api/auth/token` and verifies it against `GET /api/auth/jwks`.

Register a client, then run the authorization-code + PKCE flow:

```bash
curl -X POST /api/auth/oauth2/create-client -H 'content-type: application/json' \
  -d '{"client_name":"My App","redirect_uris":["https://app.example.com/callback"]}'
# → client_id / client_secret
# then in the browser: /api/auth/oauth2/authorize?client_id=…&redirect_uri=…&response_type=code
#   &scope=openid%20profile%20email&code_challenge=…&code_challenge_method=S256
```

The authorize endpoint sends unauthenticated users to `loginPage` (`/login`) and, for a
new client, hands off to the consent page (`/oauth2/consent`, provided) before redirecting
back to the client with a `code`. Exchange it at `POST /api/auth/oauth2/token`.

Drive it with a certified OIDC client (e.g. `openid-client`) rather than by hand — that
library also validates the id_token. **Manual round-trip checklist** for verifying an
integration: register a client → complete authorize + login + consent in the browser →
confirm the callback carries a `code` → exchange it for `access_token`/`id_token` →
call `GET /api/auth/oauth2/userinfo` with the access token.

**Consume an external IdP (SSO).** To sign users in *through* a corporate/third-party
provider you have two options, in increasing order of effort:

- **`genericOAuth` (bundled)** — any OAuth2/OIDC issuer (Google Workspace, Okta,
  Auth0, Keycloak, Microsoft Entra…), configured with env: issuer URL, client id/secret,
  and scopes. This is the recommended path for most OIDC providers and needs no extra
  dependency.
- **`@better-auth/sso` (add-on)** — for organization-scoped SSO and **SAML 2.0** IdPs
  that OIDC can't cover. It's an **enterprise add-on: off by default and a separate
  dependency** — install it only when you need SAML.

##### SAML SSO (enterprise add-on)

SAML is intentionally not wired into the starter (extra dependency, per-IdP config). Add
it deliberately:

1. `bun add --cwd apps/api @better-auth/sso`.
2. Mount the `sso()` plugin in `auth/auth.ts` (an injection target — regenerate or edit the
   assembled file; don't hand-copy the base module over it).
3. Register your IdP: metadata/entrypoint URL, the SP entity id + ACS callback
   (`/api/auth/sso/saml2/callback`), the signing certificate, and an **attribute map**
   (SAML assertion attributes → user fields such as email, name, and group/role).
4. Keep it env-gated so it stays off in environments without an IdP.

Attribute/claim mapping is deployment-specific — map your IdP's assertion (or OIDC claims)
to the app's user fields and, if you use organizations, to org membership/roles.

**Manual round-trip checklist (external IdP).** SAML can't be exercised by the automated
suite (it needs a live IdP), so verify a new integration by hand:

1. Metadata: the SP metadata is reachable and the IdP accepts the entity id + ACS URL.
2. Initiate: `/api/auth/sso/saml2/authorize` (or the org-scoped variant) redirects to the IdP.
3. Authenticate at the IdP and confirm it posts a signed assertion back to the ACS callback.
4. Assertion: signature validates against the configured certificate; attribute map yields
   the expected email/name/roles.
5. Session: a PodoKit session is created (new users provisioned per your policy) and the
   user lands authenticated.
6. Negative: a tampered/expired assertion is rejected; SSO endpoints 404 when the add-on is off.

##### SCIM provisioning (extension point)

SCIM 2.0 (automated user/group provisioning from an IdP) is **not implemented** in the
starter — it's a documented extension point. To add it, build an Elysia plugin that
implements the SCIM endpoints your IdP calls (`/scim/v2/Users`, `/scim/v2/Groups`, with
GET/POST/PUT/PATCH/DELETE), guard it with a bearer token the IdP sends, and map SCIM
resource attributes to the better-auth user/organization tables (create/update/deactivate
on the corresponding lifecycle events). Treat deactivation as a soft-disable (ban/revoke
sessions) rather than a hard delete. This lives entirely in your app code; PodoKit only
provides the identity tables it writes to.

#### Organizations: hierarchy, managers & teams

Organizations (multi-tenant teams) come from better-auth, extended where it falls short:

- **Parent organization** — orgs carry a `parentOrganizationId` (added via
  `schema.organization.additionalFields` in `auth.ts`) so they form a hierarchy. Pick a
  parent when creating an org; the list shows it. This is a data-level link — deep cycle
  checks and permission inheritance down the tree are left as extension points.
- **Managers** — a custom `manager` member role (see `auth/org-permissions.ts`, alongside
  the built-in owner/admin/member). It's role-based, so an org can have **any number of
  managers**. Assign existing users as managers when creating an org, or from the manage
  dialog.
- **Adding a member directly** — better-auth's `addMember` is a server-only call that checks
  no permission of its own, so the app exposes it through `POST /account/org-member`, which
  checks the caller first (`auth/org-members.ts`): their role in that organization must allow
  creating members (owner, admin, or manager), and only an owner can add another owner. A
  member without that permission gets 403 `ORGANIZATION_FORBIDDEN`, an unknown role gets 400
  `ORGANIZATION_ROLE_INVALID`, someone who is a member already gets 400
  `USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION`, and someone outside the organization gets the same 404
  `ORGANIZATION_NOT_FOUND` as for an organization that does not exist. Call
  `authorizeMemberAddition` before `addMember` in your own routes as well.
- **One membership per person** — a unique index keeps one `member` row per person and
  organization, which better-auth's table does not. The migration keeps the row with the
  highest role where there were several. An open invitation is canceled when its recipient
  joins another way, is removed, or leaves, and when the person who sent it may no longer
  invite to that role; accepting it then answers `INVITATION_NOT_FOUND`.
- **Leaving** — when someone is removed, leaves, or their organization is deleted, every
  session of theirs loses that active organization and its active team, and stays signed in.
  Removing someone from a team, or deleting the team, clears only the active team. better-auth
  on its own clears the session that leaves and no other (`auth/organization-hooks.ts`). Code
  that reads `activeOrganizationId` from a session row should still check the membership
  before it grants access, as `REQUEST_IDENTITY` does. An event stream keeps the organization
  it connected with until it reconnects, at most 30 minutes later.

- **Teams** — better-auth's organization teams are always mounted
  (`teams: { enabled: true }` in `auth.ts`), so the `team` and `teamMember` tables exist
  after `migrate:all`. The **Teams** switch on the admin Settings page (off by default,
  stored as the `teams` flag) opens them: while it or **Organizations** is off, the team
  endpoints (`/api/auth/organization/create-team`, `update-team`, `remove-team`,
  `list-teams`, `add-team-member`, `remove-team-member`, `list-team-members`,
  `list-user-teams`, `set-active-team`) answer 404 and `capabilities.teams` is `false`.
  Organizations start without a team and the last team can be removed. The **Teams**
  action on `/admin/organizations` lists an organization's teams, creates, renames, and
  deletes them, adds or removes members chosen from the organization's members, and
  chooses each team's managers. better-auth's `list-team-members` answers only members of
  that team, so the screens read `GET /account/team-members?organizationId=…&teamId=…`,
  which any member of the organization may call. Owners, admins, and managers of the
  organization can manage teams.

##### Team managers

better-auth judges team changes by the organization role alone. PodoKit adds managers per
team, stored in `team_manager` next to better-auth's `teamMember` (`auth/org-teams.ts`):

| | Organization owner, admin, or manager | Team manager | Team member |
| --- | --- | --- | --- |
| Create, rename, or delete a team | yes | no | no |
| Choose or dismiss team managers | yes | no | no |
| Add organization members to the team | yes | own team | no |
| Remove a team member | yes | own team, not another manager | no |
| Leave the team | yes | yes | yes |

| Endpoint | |
| --- | --- |
| `GET /account/teams` | The caller's teams, and every team of the organizations they manage, each with `member`, `manager`, `canManageMembers`, and `canManageManagers` |
| `GET /account/team-members?organizationId=…&teamId=…` | The team's members, each with `manager` |
| `GET /account/team-candidates?teamId=…&search=…` | Up to 20 organization members who can be added |
| `POST /account/team-member` `{ teamId, userId }` | Add an organization member |
| `DELETE /account/team-member?teamId=…&userId=…` | Remove a member, or leave with your own id |
| `PUT /account/team-manager` `{ teamId, userId, manager }` | Choose or dismiss a manager |

People without the admin console use `/teams`, which the account menu links to while the
setting is on, and an accepted invitation leads there too. The pages under `routes/teams` are
application-owned and render the managed `teams-page.svelte` and `team-page.svelte`. To add
what an application's teams share, give `TeamPage` a `tabs` snippet and, for a tab of your
own, the content as its children, which replace the member list. Creating organizations and
teams stays in the admin console.

Inviting people from outside the organization stays with the organization roles. Being a
manager belongs to one membership, so someone who leaves the team or the organization and
comes back is an ordinary member. Errors are `TEAM_NOT_FOUND` (404, also for anyone outside
the organization), `TEAM_FORBIDDEN` (403), `TEAM_MEMBER_NOT_FOUND` (404),
`TEAM_MEMBER_NOT_IN_ORGANIZATION` (400), and `TEAMS_DISABLED` (404) while the setting is off.

##### Memberships in application code

Resolve `MEMBERSHIPS` to decide what someone may see by the organizations and teams they
belong to now, instead of by the active organization of their session:

```ts
import { MEMBERSHIPS } from "./auth/memberships";

const memberships = services.resolve(MEMBERSHIPS);
const roles = await memberships.organizationRoles(userId, organizationId); // null: not a member
const teams = await memberships.teams(userId); // { teamId, name, organizationId, manager }[]
const manages = await memberships.canManageTeam(userId, teamId);

const stop = memberships.onChange((change) => {
  // { kind: "team-member-removed", organizationId, teamId, userId }
  if (change.userId) closeConnectionsWithoutAccess(change.userId);
});
```

The answers are about the user, not the request: call
`AuthService.requireOrganization(request, organizationId)` first, so that an API key made in
one organization does not reach another.

Each answer is one database query, so it already includes a change made on another replica.
`onChange` reports every stored change once: `member-added`, `member-removed` (removed or
left; it ends the user's teams in that organization too), `member-role-changed`,
`organization-deleted`, `team-member-added`, `team-member-removed`,
`team-manager-changed`, and `team-deleted`.
A deleted team or organization is one change without a `userId`. Deleting a user account is
not reported; their sessions end with it.

With an events provider (`events-redis`) listeners also hear about changes made on other
replicas. Delivery is best effort, so code that ends access, such as closing a socket, also
needs a periodic check of its own. A listener that throws is logged and affects neither the
request nor the other listeners.

Add your own org fields/roles the same way: extend `additionalFields` and the
`org-permissions.ts` roles, then re-run the better-auth migration.

## API endpoint contract

The paths below are the direct Elysia API paths. Browser requests that pass
through the generated SvelteKit proxy add the `/api` prefix. For example,
`GET /account/me` is exposed to browser code as `GET /api/account/me`.

Every generated API build emits an OpenAPI document and
`bun run --cwd apps/api contract` verifies that the routes for the selected
template and installed
modules are present. Better Auth contributes routes dynamically according to its
enabled plugins; its generated OpenAPI schema is merged into the same document,
so sign-in methods, callbacks, organization, passkey, two-factor, OAuth provider,
and other enabled auth endpoints are checked without maintaining a second stale
hand-written list. Inspect the complete result at `/api-docs` or
`/api-docs-json`.

| Source | Direct API endpoints |
| --- | --- |
| Core | `GET /health`<br>`GET /health/ready` |
| `todo` template | `GET /todos`<br>`GET /todos/{id}`<br>`POST /todos`<br>`PATCH /todos/{id}`<br>`DELETE /todos/{id}` |
| `auth` application routes | `GET /account/me`<br>`GET /account/locale`<br>`PUT /account/locale`<br>`GET /account/require-2fa`<br>`GET /account/capabilities`<br>`PUT /account/settings`<br>`GET /account/auth-config`<br>`PUT /account/auth-config`<br>`POST /account/org-member`<br>`GET /account/teams`<br>`GET /account/team-members`<br>`GET /account/team-candidates`<br>`POST /account/team-member`<br>`DELETE /account/team-member`<br>`PUT /account/team-manager`<br>`GET /account/api-key-scopes`<br>`GET /account/api-keys`<br>`POST /account/api-keys`<br>`DELETE /account/api-keys/{id}`<br>`GET /api/auth/get-session`<br>`POST /api/auth/sign-in/email` |
| `admin-dashboard` | `GET /site/settings`<br>`PUT /site/settings`<br>`POST /site/favicon`<br>`GET /site/favicon`<br>`POST /account/profile-image`<br>`DELETE /account/profile-image`<br>`GET /profile-images/{fileName}`<br>`GET /admin/sessions`<br>`DELETE /admin/sessions/{id}` |
| `api-key-auth` | `GET /machine/ping` |
| `audit-log` | `GET /audit-logs`<br>`GET /audit-logs/actions` |
| `analytics` | `GET /analytics/config`<br>`GET /admin/analytics/config`<br>`PUT /admin/analytics/config`<br>`DELETE /admin/analytics/config/credentials`<br>`POST /admin/analytics/config/test`<br>`GET /admin/analytics/report`<br>`GET /admin/analytics/realtime` |
| `blog` | `GET /blog`<br>`POST /blog/images`<br>`GET /blog/images/{id}`<br>`GET /blog/mine`<br>`GET /blog/manage/{slug}`<br>`GET /blog/{postRef}/comments`<br>`GET /blog/{postRef}`<br>`POST /blog`<br>`PATCH /blog/{postRef}`<br>`DELETE /blog/{postRef}`<br>`POST /blog/{postRef}/comments`<br>`PATCH /blog/comments/{id}`<br>`DELETE /blog/comments/{id}`<br>`GET /admin/blog`<br>`GET /admin/blog/{id}`<br>`POST /admin/blog`<br>`PATCH /admin/blog/{id}`<br>`DELETE /admin/blog/{id}` |
| `bullmq` | `POST /jobs`<br>`GET /jobs/{id}` |
| `jobs-local` | `POST /jobs`<br>`GET /jobs/{id}` |
| `file-upload` | `POST /files`<br>`GET /files/{key}/url`<br>`POST /files/uploads`<br>`GET /files/uploads/{id}`<br>`PUT /files/uploads/{id}/parts/{partNumber}`<br>`POST /files/uploads/{id}/complete`<br>`DELETE /files/uploads/{id}` |
| `job-progress` | `POST /progress` |
| `notifier` | `GET /admin/notifier/config`<br>`PUT /admin/notifier/config`<br>`POST /admin/notifier/test`<br>`GET /admin/notifier/channels`<br>`GET`, `POST /admin/notifier/targets`<br>`PATCH`, `DELETE /admin/notifier/targets/{id}`<br>`POST /admin/notifier/targets/{id}/test`<br>`GET`, `POST /admin/notifier/rules`<br>`PATCH`, `DELETE /admin/notifier/rules/{id}`<br>`GET /admin/notifier/deliveries`<br>`GET`, `POST /notify/actions/{token}`<br>`GET`, `POST`, `DELETE /notify/telegram/link` |
| `object-storage-s3` | `PUT /storage/{key}`<br>`GET /storage/{key}`<br>`GET /storage/{key}/presigned` |
| `object-storage-local` | `GET /files/content/*`<br>`PUT /storage/{key}`<br>`GET /storage/{key}`<br>`GET /storage/{key}/presigned` |
| `redis` | `PUT /cache/{key}`<br>`GET /cache/{key}` |
| `sse` | `GET /events/stream`<br>`POST /events` |

For blog routes, `postRef` is the post slug on public read and comment
operations and the post UUID on owner update and delete operations. One neutral
parameter name is required because Elysia shares the structural router position
across HTTP methods.

`mailer`, `logging`, and `rate-limit` modify shared application behavior and do
not add endpoints of their own.

## Where modules come from

`podo add <name>` resolves a module from either:

1. the **bundled** modules that ship with the CLI (everything documented above), or
2. an **installed npm package** `@podosoft/podokit-module-<name>` (or a
   fully-qualified `@scope/pkg` name) in your project.

This keeps the core lean and lets modules — including third-party ones — ship and
version independently. A package module is just a `module.manifest.json` (with a
`manifestVersion`) plus a `files/` overlay, resolved and applied exactly like a
bundled one; the CLI rejects a manifest that needs a newer PodoKit. Manifest v2
can also declare idempotent path `migrations` for file or directory moves and
verified text replacements, and manifest v4 can declare
[direct API paths](#module-direct-api-paths). A module's
`requiredProjectFiles` and `requiredProjectContents` are checked before files,
dependencies, or marker injections are changed, so an older generated project
fails closed with an update instruction rather than receiving broken imports or
incompatible types. A module's
legacy `dependencies`, `devDependencies`, and `scripts` fields apply to its
`targetApp`. Modules spanning several workspace apps can add the same sections
under `packageOverlays.<app>`; `podo add`, `update`, and `remove` apply them
symmetrically. `podo add` with no argument lists both bundled and installed
package modules.

## Module direct API paths

Some module routes take request bodies larger than the web server's
`BODY_SIZE_LIMIT`, so the gateway has to send them straight to the API (see
[direct API paths](deployment.md#direct-api-paths)). A module declares those
prefixes in its manifest:

```json
{
  "manifestVersion": 4,
  "name": "file-upload",
  "apiPaths": ["/api/files/uploads/"]
}
```

Each entry follows the same rules as `exposure.apiPaths`: a static prefix under
`/api/`, outside `/api/auth`, without wildcards or overlapping entries. The CLI
rejects a manifest that breaks them before it changes anything. The development
configuration and the deployment profiles belong to the application, so the CLI
edits only their `apiPaths` lists, keeps every other key and the file's
indentation, and never writes a file that would stop validating:

- `podo add` appends each path to `apiPaths` in `.podokit/dev.json` (creating
  the key when it is missing) and to `exposure.apiPaths` in every
  `.podokit/deploy/*.json` profile, then prints what it added. A path that an
  existing entry already covers is left alone. A path that would overlap
  another entry or cover a WebSocket path, or a profile that cannot route
  direct paths (Kubernetes `nodePort` exposure), is reported and left for you
  to resolve. A missing `.podokit/dev.json` is reported, not created.
- `.podokit/manifest.json` records the paths under the module's
  `appliedApiPaths`, and `podo deploy init` copies them into new profiles.
- `podo remove` deletes the exact paths the module contributed unless another
  installed module still declares them. A Compose profile whose
  `trustedProxyCidrs` would be left without a direct path keeps it, and the
  CLI reports that.
- `podo update` lists the paths a newer module version declares under "Direct
  API paths to add" and writes them with `--apply`, using the same rules. A path
  you deleted after it was added stays deleted.

## Adding admin nav & settings (module registry)

### Admin navigation

Add the application's own admin pages to the sidebar in `APP_ADMIN_NAV` in the
application-owned `apps/web/src/lib/admin/app-nav.ts` instead of editing the
managed `admin-sidebar.svelte`. The sidebar lists them after PodoKit's pages and
before module entries and Settings:

```ts
import FileTextIcon from "@lucide/svelte/icons/file-text";
import type { AdminNavEntry } from "./registry.svelte.js";

export const APP_ADMIN_NAV: readonly AdminNavEntry[] = [
  { href: "/admin/reports", label: (t) => t.reports.nav, icon: FileTextIcon, adminOnly: true },
];
```

Put the label in the app-owned `i18n/catalogs/app/*.json` files. `adminOnly`
hides an entry from users whose role is not `admin`.

### Application settings

The API's application flags (`APP_FLAG_DEFAULTS`, see [auth](#auth-better-auth))
get one switch each on an **Application** tab of the admin Settings page when
`APP_FLAG_SETTINGS` in the application-owned `apps/web/src/lib/admin/app-flags.ts`
lists them. The tab follows PodoKit's and the modules' tabs and is hidden while
the list is empty:

```ts
import type { AppFlagSetting } from "./registry.svelte.js";

export const APP_FLAG_SETTINGS: readonly AppFlagSetting[] = [
  { flag: "reportsEnabled", label: (t) => t.reports.flag, description: (t) => t.reports.flagDescription },
];
```

Put the label and description in the app-owned `i18n/catalogs/app/*.json`
files. A switch saves through `PUT /account/settings`, so it needs an
administrator and applies at once, like the feature switches on the
Authentication tab; neither writes an audit entry. A listed flag the API does not
report shows as not available. The managed `tests/ui/app-flags.ui.spec.ts`
checks the tab against the list and, with `@exclusive`, saves the first flag.

### Module entries

When `admin-dashboard` is installed, a module can add its own **sidebar nav entry**
and **settings tab** by injecting into the registry
`apps/web/src/lib/admin/registry.svelte.ts` at its `// podokit:begin/end:admin-nav`
and `:admin-settings` markers. The sidebar and the settings page render from these
arrays, so the admin menu grows and shrinks with the installed module set — no
edits to `admin-sidebar.svelte` or the settings page. A nav entry is
`{ href, key, icon, adminOnly? }` (with `key` an i18n `nav` key the module also
adds); a settings tab is `{ value, label, icon?, component }`, where `icon` is a
Lucide icon shown before the tab's label.

A module can also add a section to the signed-in person's own account page
(`/account`) at the `// podokit:begin/end:account-sections` markers of the same
file, as `{ value, label, icon?, component }`. The account page lists module sections
after its own and before the danger zone; `notifier` adds *Notifications* there.

## Removing a module

`podo remove <module>` is the inverse of `podo add`: it un-wires the module's
marker injections, deletes the files it added, prunes the `package.json`
dependencies/scripts and `.env.example` lines it introduced, and drops it from
`.podokit/manifest.json` and the lock. Files that you share with the module, such as
`.env.example` and `AGENTS.md`, are then as they were before it, with your own text.

It is deliberately conservative:

- **No cascade.** A module another installed module still requires is refused —
  remove the dependent first. (Removing a module does *not* auto-remove the
  modules it once pulled in; remove those explicitly if you no longer want them.)
- **Your edits are kept.** A module file you have edited is left in place and
  reported, rather than deleted — remove it by hand if you want it gone.
- **Shared files are handed back.** A file that the template or another installed
  module has too, such as `apps/web/src/hooks.server.ts` with `admin-dashboard`, gets
  that version back. Your edits are merged into it; when they change the same lines,
  nothing is removed and the files are named, with the same two ways on as for
  [`podo add`](#files-you-edited-or-added-yourself). The deps and env lines that
  the template or another module still declares stay.
- **Your packages stay.** A package that the module declares is kept, and named with
  the reason, when you had it in `package.json` before the module, when you changed its
  version, or when a file or a script of yours in that app names it. `podo add` records
  what you had before as `ownersBefore` in `.podokit/manifest.json`. PodoKit 1.16.1 and
  earlier did not, so a package of a module they added also stays when you have edited
  that `package.json`. Take it out with `bun remove` if nothing needs it.
- **Edited owned files stay owned.** Module-owned globs are removed with the
  module unless another module or a preserved edited file still needs them.
- **Shared direct API paths stay.** The module's
  [direct API paths](#module-direct-api-paths) leave `.podokit/dev.json` and the
  deployment profiles unless another installed module declares them too.

Database tables a module created are **not** dropped — removing the code leaves
your data intact. Drop them yourself with a migration if you no longer need them.

## Keeping modules up to date

Modules are wired into your project through `.podokit/` fenced regions, so a
later `podo update` can bring their improvements into a project you've already
customized. See [updating.md](updating.md).
