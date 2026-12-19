# Development

Develop a generated application with host processes or containers, or work on
PodoKit templates, modules, and packages with a local verification app. For
project creation and infrastructure choices, start with
[Getting Started](getting-started.md) and [Runtime providers](providers.md).

## Generate a local verification app

From the PodoKit monorepo root:

```bash
node scripts/dev-app.mjs /tmp/myapp
node scripts/dev-app.mjs /tmp/myapp --add auth,admin-dashboard
node scripts/dev-app.mjs /tmp/myapp --add admin-dashboard,rate-limit,audit-log,file-upload,blog,analytics
node scripts/dev-app.mjs /tmp/myapp --template todo --no-build
node scripts/dev-app.mjs /tmp/podokit --template todo --database sqlite --local-providers
```

The helper builds the monorepo, runs the local CLI, links unpublished local
`@podosoft/*` packages, applies requested modules, and runs `bun install`. A
module published as its own package, such as `blog` or `analytics`, is
installed from `packages/podokit-module-<name>` and added after the bundled
modules, so list the modules it requires as well. It
ends with the time each phase took. The links point at the checkout the helper
ran from, so regenerate the app after removing that checkout or worktree; with a
warm Bun cache and twelve modules, the whole run took 13 seconds (2026-10-16).
After changing `packages/api-client`, rebuild it in the PodoKit monorepo and
refresh the generated app:

```bash
npm run build -w @podosoft/podokit-api-client
cd /tmp/myapp
bun install
```

The PodoKit monorepo itself continues to use npm and Node-based release tooling.
Generated PodoKit v1 applications use Bun 1.4.4.

### SvelteKit source imports

SvelteKit 3 projects use the `#lib/*` package import declared in
`apps/web/package.json`; Vite aliases and the removed legacy alias are not part of
the generated project. Include the real extension in every specifier, for example
`#lib/api.js`, `#lib/components/account-menu.svelte`, or
`#lib/components/ui/button/index.js`. The web TypeScript project intentionally
includes only `src` and `vite.config.ts`, so a production `build/` is never checked
again as application source by `svelte-check`.

Container image builds can resolve unpublished packages through a local
Verdaccio registry by setting `PODOKIT_NPM_REGISTRY` to a container-reachable
address. Use this only with a read-open local registry and never pass registry
tokens through the build argument.

## Run a generated application

Generated applications support two development layouts:

| | Host process | Containerized (`compose.dev.yaml`) |
| --- | --- | --- |
| Web/API | `bun run dev` on the host | Bun runs inside containers |
| Dependencies | SQLite/memory/local files, or external services with host connections | Internal Docker networks |
| URL | `localhost:5001` and `:5002` | `http://<project>.localhost` |
| Best fit | One quick local project | Several projects and deployment parity |

### Host process

For a simple single-process app, select SQLite, memory cache/events, local
files, and local jobs using the
[local setup](getting-started.md#small-app-with-local-providers). Skip Docker
entirely for that combination. The reference host Compose file always starts
PostgreSQL when invoked, even if the application selects SQLite.

For PostgreSQL-backed development:

```bash
cd /tmp/myapp
docker compose -f infra/docker/docker-compose.yml up -d
docker compose -f infra/docker/docker-compose.yml --profile dev up -d
bun run --cwd apps/api migrate:all
bun run dev
```

The root `dev` script starts the Elysia API on port 5002 and SvelteKit on port
5001. Use `--profile cache` when host development needs Redis, and the
`minio.compose.yml` overlay from `object-storage-s3` for Silo. `--profile dev`
adds Mailpit and the SMS sink. The containerized `podo dev` loop detects module
profiles; direct `docker compose` commands need explicit profiles/overlays.

### Containerized development

```bash
cd /tmp/myapp
podo dev watch
# or use a detached stack:
podo dev up -d

# Migrate by hand, for example to see a failing migration's full output:
podo dev exec api bun run --cwd apps/api migrate:all
```

The API container applies pending migrations itself before every start:
`podo dev` sets `PODOKIT_DEV_MIGRATE=true` for it, and the API runs
`migrate:all` (Better Auth's schema and the application migrations) before it
listens. Compose Watch restarts the API container whenever a file under
`apps/api/src` changes, so a migration that arrives with a pull or a rebase
reaches the development database before a request needs it, and so does a module
you just added. The log names what ran (`Applied 1 migration: ...`) and how long
it took; when the auth schema itself is pending, Better Auth first reports a
schema mismatch as the API loads, and the following lines show it created; with nothing pending it adds about 0.7 s to a restart. A failing
migration does not stop the API: the error stays in `podo dev logs api`,
`/api/health/ready` reports a `migrations` check that is down, and the API runs
`migrate:all` again after 1 s, then after twice the previous wait, up to every
10 s, until it succeeds. A database that was down while the API started is
picked up once it is back, without a restart. Write a hand-made migration completely before you save it, because a
saved migration runs at the next restart; `migration:revert` undoes the last one.
The flag is ignored in production, where the deployment's migration step owns
the schema. Set `PODOKIT_DEV_MIGRATE=true` in `apps/api/.env` to get the same
behaviour from `bun run dev` on the host.

Use `npx @podosoft/podokit dev ...` when `podo` is not installed globally.

The containers read their environment from `.env.docker`, which Git ignores
because it holds local secrets. The committed `.env.docker.example` carries the
development defaults. When `.env.docker` is missing, as in a fresh clone, every
`podo dev` command except `url` creates it from the example and fills each empty
`*_SECRET` value, such as `BETTER_AUTH_SECRET`, with a random value. An existing
`.env.docker` is never changed. `podo dev env` creates the file without starting
anything; the devcontainer runs it as its `initializeCommand`. Keep shared,
non-secret settings in `.env.docker.example` and put credentials such as OAuth
client secrets only in `.env.docker`. A project generated before the example
existed gets it, with its `.gitignore` exception, from `podo update --apply`;
copy any shared values you added to `.env.docker` into the example and commit
it.

The shared loopback Traefik gateway routes each committed
`.podokit/dev.json` hostname to its web container. `podo dev` also sets
`CORS_ORIGIN` (the hostname, `publicUrl` when declared, the `publicUrls` of an
uncommitted `.podokit/dev.local.json`, and `http://localhost`)
and `BETTER_AUTH_URL` (`http://<hostname>`) for the web and API containers from
the same file, overriding `.env.docker`, so renaming the host is a one-file
change. The two values in `.env.docker.example` serve `compose.dev.yaml` run
without `podo dev`, such as from the devcontainer, and are rendered from
`.podokit/dev.json` too. SvelteKit proxies
`/api/*` internally to Elysia, so browsers use one origin.

Every project's containers stay on the project's own Compose network, so `web`
and `api` (and `BACKEND_INTERNAL_URL=http://api:5002`) always name the same
project's services. Compose registers a service under its plain name on every
network it joins, so `podo dev` never attaches web or api to the shared
`podokit-dev-gateway` network. Instead it adds one gateway link per project: a
small Traefik container whose service name is the project's unique alias
(`podokit-<name>-<hash>`). The link joins both networks and passes TCP
connections through to the web container and, for the paths below, to the API, so
the gateway's `X-Forwarded-*` headers reach them unchanged. A request that
reaches the link in the moment after it starts, before it loads its TCP
forwards, gets a 404 from the link, which then closes that connection, so the
next request goes through. Its memory limit is
128 MiB; set `GATEWAY_LINK_MEM_LIMIT` to change it. Do not attach services of
your own to `podokit-dev-gateway`: every project's containers there would reach
them by their plain service names.

If the API exposes a WebSocket endpoint, add its exact path to the same file:

```json
{
  "schemaVersion": 1,
  "hostname": "myapp.localhost",
  "webSocketPaths": ["/events/ws"]
}
```

Only these exact paths are routed directly to the API; all other paths stay on the
web service. The gateway forwards cookies and proxy headers, but the API must
authenticate the upgrade request. Add `publicUrl` when a stable HTTPS tunnel sends
its public `Host` header to the loopback gateway.

A tunnel that only one machine uses, or whose hostname must not appear in the
repository (a public project's private development URL, for example), goes in
`.podokit/dev.local.json` instead. Git ignores this file in a new project; in an
older one, add `.podokit/dev.local.json` to `.gitignore` (`podo update` reports
the line as a template change, and `podo dev` warns while the file is not
ignored):

```json
{
  "publicUrls": ["https://myapp-tunnel.example.com"]
}
```

`podo dev` adds each origin to the committed `publicUrl`: the gateway routes its
host, `CORS_ORIGIN` lists it so sign-in from that origin is not refused, and
`PODOKIT_DEV_AUTH_URL` may name it. A file rather than an environment variable,
so every `podo dev` command renders the same origins and a later `up` does not
silently drop them. The origins reach only `.podokit/runtime/` and the gateway
registry under your home directory, never a committed file. `CORS_ORIGIN` in
`.env.docker` stays ignored, and an unknown key in `dev.local.json` is an error.

Routes that accept bodies larger than the web server's `BODY_SIZE_LIMIT` (3 MiB by
default), such as file uploads, go in `apiPaths`:

```json
{
  "schemaVersion": 1,
  "hostname": "myapp.localhost",
  "apiPaths": ["/api/files/uploads/"]
}
```

Each entry covers its own path and every path below it. The gateway removes `/api`
and sends the request straight to the API container, so
`/api/files/uploads/u1/parts/2` reaches the API as `/files/uploads/u1/parts/2`
without passing through SvelteKit. The rules and their security implications are
the same as for `exposure.apiPaths` in a
[deployment profile](deployment.md#direct-api-paths); list the same paths in both.
Modules that need a direct path add it to both when you run `podo add`: the
`file-upload` module's [resumable uploads](modules.md#resumable-uploads) add
`/api/files/uploads/`. See
[module direct API paths](modules.md#module-direct-api-paths).

`podo dev watch` delegates to Compose Watch. Vite handles web HMR and Bun's
watch process reloads the Elysia API. Compose Watch syncs edits into the running
containers, not into their images, and it syncs only edits made after it
starts. So `podo dev watch` first runs `docker compose up --build --detach` from
the work tree and then `docker compose watch --no-up`, and `podo dev up` runs
`docker compose up --build`: when Compose recreates a container, for example
after a memory limit or `.env.docker` change, the new container runs the current
source instead of the last built image. While it watches, `podo dev watch` also
follows the project's container starts. When something else recreates a synced
service from an image older than its synced files, such as `docker compose up
--no-build` from another terminal, it prints
`podo dev: web was recreated from an image older than its synced files` and runs
`up --build --detach --no-deps` for that service, and Watch keeps syncing into the
new container. A restart keeps the container and its synced files, so it is not
checked, and neither is a one-off `docker compose run` container, such as a
second API that a test starts. When Watch rebuilds a service, it also recreates
each dependency whose container differs from the configuration Watch loaded, for
example an API container that `podo dev up -d` created after `.env.docker`
changed, and starts only the rebuilt service. `podo dev watch` then starts that
dependency (`up --detach --wait --no-build --no-deps`) as soon as the service that
depends on it starts, and says so; restart `podo dev watch` after changing the
configuration so Watch loads it. Set memory limits in the project's `.env` rather than only in the
shell of another command, because that rebuild uses `podo dev watch`'s
environment. Pass `--no-build` to start from the existing images; `podo dev watch
--no-build` then only reports a stale recreated container. `--no-up` keeps the
running containers and skips the first `up`. Use `podo dev ps`, `logs`, `exec`, and
`down` for lifecycle operations. `podo dev down` first stops the Compose Watch
that `podo dev watch` started for the same project, found by the project's
`.podokit/runtime/dev.compose.yaml` path in its command line, and waits for it
to exit. Compose holds a per-project lock while it watches, so a watch left
running made the next `podo dev watch` fail with "cannot take exclusive lock".
Watches of other projects and the shared gateway are not touched. The stopped
`podo dev watch` prints `Stopped watching.` and exits successfully. Install native dependencies inside the target
container with `podo dev exec api bun install` when validating Linux-specific
artifacts.

The generated `vite.config.ts` adds a `podokit:refresh-recreated-files` plugin to
the development server. Vite keeps a module's last transform when its file is
deleted and does not drop it when the file is created again, and
vite-plugin-svelte compares the returning component with that stale result, so a
component that a rebase or branch switch deleted and re-created kept serving its
first version to the browser until its next edit. The plugin invalidates the
file's modules before the other hot-update hooks run. It applies to host
development (`bun run dev`) as well.

Every service in `compose.dev.yaml` has a memory limit equal to its swap limit.
A runaway process is OOM-killed inside its container instead of exhausting the
host. The defaults are:

| Variable | Service | Default |
| --- | --- | --- |
| `API_MEM_LIMIT` | `api` | `2g` |
| `WEB_MEM_LIMIT` | `web` | `3g` |
| `WORKER_MEM_LIMIT` | `worker` | `1g` |
| `POSTGRES_MEM_LIMIT` | `postgres` | `1g` |
| `REDIS_MEM_LIMIT` | `redis` | `256m` |
| `MINIO_MEM_LIMIT` | `minio` | `512m` |
| `MINIO_INIT_MEM_LIMIT` | `minio-init` | `128m` |
| `TRAEFIK_MEM_LIMIT` | legacy `traefik` | `256m` |

`podo dev` runs `docker compose` from the project root with your shell
environment, so Compose reads a limit from the shell or from the project's
`.env` file. `.env.docker` only sets variables inside the containers and does
not change a limit.

```bash
API_MEM_LIMIT=3g podo dev up -d
# or persist it for this project:
echo "API_MEM_LIMIT=3g" >> .env
```

The Vite development server keeps every module it has transformed for the
browser and for server rendering, so its memory grows with the pages a session
opens. A full Playwright run against the stack opens nearly all of them: in one
application with about 530 tests on two workers, the web container peaked at
1.83 GiB and the former 2 GiB default stopped it twice with an out-of-memory
kill, so the default is 3 GiB. Raise `WEB_MEM_LIMIT` if the web container of a
larger application is OOM-killed (`docker inspect <container> --format
'{{.State.OOMKilled}}'`).

Compose applies a changed limit when it recreates the container, for example on
the next `podo dev up -d`. The devcontainer attaches the editor to the `api`
container, so raise `API_MEM_LIMIT` if editor tooling runs out of memory there.

OAuth providers should use a stable HTTPS development origin rather than
registering changing local ports. See
[OAuth development over HTTPS](oauth-development.md).

## Verify template and module changes

Provider implementations share contracts from `@podosoft/podokit-runtime`.
Use `podo provider list` to inspect a generated app and verify both the selected
provider and every feature module that consumes its capability. Local providers
must be tested with one API process; distributed providers must still exercise
their real backing services. See [Runtime providers](providers.md).

Run static gates in a freshly generated app:

```bash
node scripts/dev-app.mjs /tmp/myapp --add <module>
cd /tmp/myapp
bun run lint
bun run test
bun run build
bun run --cwd apps/api contract
```

The API build, runtime, migrations, worker, and unit tests must use Bun 1.4.4.
The contract command assembles the actual Elysia application, merges Better
Auth's generated OpenAPI schema, and verifies every expected template/module
route. Keep parameter names consistent at each structural position across the
whole application. For example, `/hosts/:hostId` and
`/hosts/:hostId/files/:path` are compatible, but mixing `/hosts/:id` with
`/hosts/:hostId/files` is rejected because the underlying radix router stores
one parameter name at that position. The contract gate checks this before the
first request reaches the router.

Playwright is the one Node-runtime test-tool exception. The package officially
supports Node, and `bunx playwright` intentionally respects its Node shebang.
Do not add `--bun` when running Playwright.

For authentication, cookies, browser behavior, queues, Redis, object storage,
or migrations, also exercise the feature against a live generated stack.
Request handling differs between the Vite dev server and the built web server:
the [cross-site form check](templates.md#cross-site-form-check), like SvelteKit's,
runs only in the build. Check changes to hooks, the `/api` proxy, or form
submissions against `bun build/index.js`, as `e2e-ci.mjs` does, and not only
against `bun run dev`.
Run the full Verdaccio gate once per ready batch:

```bash
node scripts/e2e-ci.mjs --smoke
```

This publishes the local packages to an isolated registry, creates a fresh app
through the real CLI path, installs it with Bun, runs migrations and the API
contract, builds and starts the Bun API/worker and SvelteKit web app, then runs
the shipped Playwright suite. See [testing.md](testing.md) for the verification
levels and available modes.

## Testing

Generated applications expose:

```bash
bun run lint
bun run test
bun run build
bun run test:e2e
bun run test:e2e:api
bun run test:e2e:ui
```

Use `E2E_BASE_URL=http://myapp.localhost bun run test:e2e` against a
containerized development stack. Tests that require external IdPs or production
cloud credentials must document their manual verification boundary.

## Popup icons

The fullstack template includes `#lib/components/popup-icon.svelte`. Use it with a named Lucide component next to the translated label of a dropdown action, popup choice, or dialog title. It aligns the icon at 16 pixels and hides the decorative SVG from assistive technology. Give icon-only triggers a translated accessible name.

```svelte
<script lang="ts">
  import CopyIcon from "@lucide/svelte/icons/copy";
  import PopupIcon from "#lib/components/popup-icon.svelte";
  import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.js";
  let { actionsLabel, copyLabel, copy }: {
    actionsLabel: string; copyLabel: string; copy: () => void;
  } = $props();
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger>{actionsLabel}</DropdownMenu.Trigger>
  <DropdownMenu.Content>
    <DropdownMenu.Item onSelect={copy}>
      <PopupIcon icon={CopyIcon} /> {copyLabel}
    </DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>
```

Keep keyboard navigation and focus management in the shadcn-svelte primitives. See [Lucide for Svelte](https://lucide.dev/guide/svelte).

## Label icons

Every screen the templates generate puts a Lucide icon before a page title, a card
or section title, a tab, a navigation button, a categorical status badge, and an
alert, so a person can find a place by its shape as well as its words. Use
`#lib/components/label-icon.svelte` for the same in your own screens:

| `size` | Where | Drawn as |
|---|---|---|
| `page` | before a page's `h1` | 24 pixels, muted |
| `section` | before a card or section title | 16 pixels, muted |
| `inline` (default) | inside a tab, button, badge, or alert | sized and coloured by that control |

```svelte
<script lang="ts">
  import UsersIcon from "@lucide/svelte/icons/users";
  import LabelIcon from "#lib/components/label-icon.svelte";
  let { title }: { title: string } = $props();
</script>

<h1 class="flex items-center gap-2 text-2xl font-semibold">
  <LabelIcon icon={UsersIcon} size="page" />{title}
</h1>
```

The icon is decorative (`aria-hidden`), so the words stay the accessible name. Use
one icon per concept across screens: the admin sidebar's icons (`#lib/admin/nav.ts`)
are also the icons of those pages' titles. A module's admin Settings tab can show an
icon too: give its `moduleSettingsSections` entry an `icon`.

## Data tables

Admin list views (users, sessions, audit log, organizations, and the API
keys / passkeys / sessions tables on the account page) share one table
component, `#lib/components/data-table.svelte`, so the header, sortable columns
(asc/desc), and the pagination footer behave the same everywhere. Use it for
**every** table — do not assemble `Table.Root`/`Table.Header`/`Table.Body`
primitives by hand, whether the table is on a page or inside a dialog/modal, and
even when the row count is small enough that pagination rarely shows. The users
page is the reference implementation.

The pagination lives **inside the table's frame**: `DataTable` renders
`TablePagination` as the last line of the bordered box, below the part that scrolls
sideways, so the page buttons stay in view on a phone. Never place a pagination control
of your own below the table. Pass `perPage={0}` if a table genuinely needs no footer.

Sortable headers are the default: give every data column `sortable: true` (only
action/status-style columns stay non-sortable), and supply a `value` accessor for
nested or derived sort keys.

Define columns and render each row's cells with a `row` snippet:

```svelte
<script lang="ts">
  import TypeIcon from "@lucide/svelte/icons/type";
  import CalendarIcon from "@lucide/svelte/icons/calendar";
  import * as Table from "#lib/components/ui/table/index.js";
  import DataTable, { type DataTableColumn, type SortState } from "#lib/components/data-table.svelte";
  import { cn } from "#lib/utils.js";

  let rows = $state<Item[]>([]);
  let page = $state(1);
  let sort = $state<SortState | null>({ key: "createdAt", dir: "desc" });

  const columns: DataTableColumn<Item>[] = [
    { key: "name", label: "Name", icon: TypeIcon, sortable: true },
    { key: "createdAt", label: "Created", icon: CalendarIcon, sortable: true, hideBelow: "md" },
    { key: "actions", label: "", class: "w-10" }, // non-sortable, no icon
  ];
</script>

<DataTable
  {columns}
  {rows}
  getKey={(r) => r.id}
  bind:sort
  bind:page
  perPage={10}
  ariaLabel="Items"
  label={`${rows.length} items`}
>
  {#snippet row(r, { cellClass })}
    <Table.Cell class={cellClass("name")}>{r.name}</Table.Cell>
    <Table.Cell class={cn(cellClass("createdAt"), "text-muted-foreground")}>{r.createdAt}</Table.Cell>
    <Table.Cell class={cellClass("actions")}><!-- actions --></Table.Cell>
  {/snippet}
</DataTable>
```

For responsive tables, set `hideBelow` to `sm`, `md`, `lg`, or `xl`. `DataTable`
hides the column's header and, by position, its cell in every row, so hiding a
column cannot shift the remaining cells; the row context's `cellClass(columnKey)`
still applies the same class when a snippet wants it. Below `md` cells wrap, so a
table never scrolls sideways on a phone; repeat the values a phone hides inside
the row or its menu (docs/design.md, "Lists"). Existing one-argument row snippets remain valid when no
responsive column behavior is needed. Give each table an `ariaLabel` when a
page or dialog can contain more than one table; tests should scope row assertions to
that table, and pagination to the `[data-slot="data-table"]` frame around it.

Give every data column an `icon`, a Lucide component drawn before the label the
way Notion marks a property's type: 14 pixels and muted, the size of the sort
arrows, so a header never grows taller or wraps. The icon is hidden from
assistive technology (`aria-hidden`), so the label stays the header's accessible
name. Leave it out of an actions column. Use the icon the other tables give the
same concept:

| Concept | Icon | Columns in the generated screens |
|---|---|---|
| name, title | `Type` | users, organizations, teams, members, passkeys, API keys, notification targets and deliveries, blog posts, analytics page titles |
| email address | `AtSign` | users, team members |
| role | `ShieldUser` | users, teams, team members |
| status | `CircleDot` | users, account sessions, notification deliveries, blog posts |
| any date or time | `Calendar` | joined, created, since, expires, when, updated, published, analytics date |
| IP address | `Globe` | sessions, account sessions, audit log |
| device | `MonitorSmartphone` | sessions, account sessions, analytics devices |
| user, actor, author | `User` | sessions, audit log, blog posts |
| action, event | `Zap` | audit log, notification rules and deliveries, analytics key events |
| audit target | `Target` | audit log |
| count | `Hash` | team members, notification delivery attempts |
| error | `CircleAlert` | notification deliveries |
| organization | `Building2` | parent organization, teams |
| slug | `Tag` | organizations |
| API key | `KeyRound` | API keys |
| notification channel | `Radio` | notification targets, analytics channels |
| notification target | `BellRing` | notification rules and deliveries |
| on/off switch | `ToggleRight` | notification targets and rules |
| severity | `Gauge` | notification rules |
| throttle | `Timer` | notification rules |
| analytics metric | `Users` · `Activity` · `Eye` · `FileText` | active users · sessions · views · page path |

Most of these icons already name the same thing elsewhere in the app: the admin
sidebar, the notifier's tabs, and the account page's cards.

A column's `head` snippet replaces its label, icon, and sort button in the header, for
example a select-all checkbox for bulk actions. Give the control its own
accessible name:

```svelte
{#snippet selectAll()}
  <Checkbox aria-label="Select all rows" checked={allSelected} onCheckedChange={toggleAll} />
{/snippet}

<DataTable columns={[{ key: "select", label: "Selected", head: selectAll, class: "w-10" }, ...columns]} {rows} {row} />
```

Two modes:

- **Client (default)** — pass all `rows`; sorting and paging happen in the
  component. For nested/derived sort keys, give the column a `value` accessor
  (e.g. `value: (s) => s.user.email`). Used by bounded lists such as the
  account page's sessions, passkeys, and API keys.
- **Manual / server** — set `manualSort` + `manualPagination`, pass the server
  `total`, and refetch in `onChange` using the emitted `sort` (`sortBy` /
  `sortDirection`) and `page`. Use for lists that grow with your user base. The
  admin users page (offset paging through Better Auth `listUsers`) and sessions
  page (keyset paging through `GET /admin/sessions`, where the pager offers the
  pages visited so far plus the next one) are the reference implementations.
  A cursor-paged list such as the audit log has no total: its `total` grows as
  pages load (`#lib/audit-log.ts` keeps the cursor for each page), and only the
  column the cursor follows (time) can sort.

`DataTable` draws the pagination itself, via `TablePagination`; don't add a separate
pager outside the table.

## Mobile safe areas

The generated viewport is deliberately safe by default:
`width=device-width, initial-scale=1`. Add `viewport-fit=cover` only when an
application-owned layout intentionally renders edge to edge and also applies
`env(safe-area-inset-top)`, `env(safe-area-inset-right)`,
`env(safe-area-inset-bottom)`, and `env(safe-area-inset-left)` padding where
needed. Enabling cover without those layout rules can place controls under a
notch or home indicator.

## Search & filters (TableToolbar)

Pair a `TableToolbar` with the `DataTable` for list views that need search or
filters, so the toolbar looks and behaves the same everywhere:

```
[Email v] [input        ] [ Search ]   [Role  All v] [Status  All v]
```

It is one quiet row with no box: the search group first, the filters after it,
wrapping only when the row does not fit. On a phone the search group takes the
first row and each filter its own, all from the same left edge, 44px tall on
touch. A filter's name is part of its control ("Role All"); `filterHeading` and
`searchHeading` name the filter group and the search form for screen readers.
Without filters or search fields the toolbar renders nothing.

- The **search field is a `select`** (`searchFields`), so a page can search by
  Email, Name, ... — free-text columns that can't be a filter.
- **Filters + search apply together** on the Search button / Enter — never per
  keystroke, and a filter `select` only stages a value until Search runs. This
  lets several filter + search conditions apply in one pass. Keep the live values
  in `search` / `filterValues` and copy them to your *applied* state in
  `onSearch` (the applied state is what the table reads).

Apply the results client-side (filter the rows you pass to `DataTable`) for
bounded lists. For lists that grow with your user base, refetch the first page
in `onSearch` and use the DataTable's manual mode, as the users, sessions, and
audit-log pages do.

## Releasing

Releases are managed with [Changesets](https://github.com/changesets/changesets).
The model separates **landing code** from **publishing**: merging to `main` never
publishes anything, and versions climb only when a release is deliberately cut.
This lets work accumulate on `main` and ship as one release when enough has piled
up, instead of a version bump per merge.

### Publishing authentication

The Release workflow uses npm
[trusted publishing](https://docs.npmjs.com/trusted-publishers/) with GitHub
Actions OIDC. It runs on a GitHub-hosted runner with `id-token: write` and installs
the pinned npm 11.17.0 before installing or publishing packages. Node 22.23.4
bundles npm 10, while trusted publishing requires npm 11.5.1 or later. No npm
publishing token is supplied to the workflow.

Each published package needs its own trusted publisher configuration. Use the
repository owner and name, workflow filename `release.yml`, an empty environment
name, and permission to run `npm publish`. An organization-level configuration
does not cover all its packages. Self-hosted runners are not supported.
New configurations automatically include `npm stage publish`; direct publishing
must be explicitly allowed. This workflow does not need `npm dist-tag` permission.

When adding a new workspace package, complete these steps in order:

1. Build and inspect the package from the intended release commit. Publish its
   first version locally using an authenticated maintainer session and
   `npm publish -w <package-name> --provenance=false`. Local publishing cannot
   generate the CI provenance required by the package's `publishConfig`.
2. Register the package's trusted publisher, then verify its repository,
   `release.yml` filename, environment, and publish permission. The package must
   already exist on npm before the publisher can be registered. New unvalidated
   configurations expire after 48 hours, so complete the first OIDC publish
   within that window.
3. Add its publish step to `release.yml` in dependency order and update the
   workflow tests. Verify the first OIDC release before requiring two-factor
   authentication and disallowing tokens in the package's publishing settings.

The first locally published version has no provenance attestation. Later
versions published by the Release workflow include provenance automatically.

### Release sequence

**1. Changes accumulate.** Each PR that touches a published package adds a
changeset (`npm run changeset`; see [CONTRIBUTING.md](../CONTRIBUTING.md)). The
changeset files sit in `.changeset/` and pile up as PRs merge.

**2. The Version Packages PR.** Every push to `main` runs
[`.github/workflows/version.yml`](../.github/workflows/version.yml), which keeps a
single **"Version Packages"** PR up to date. It runs `npm run version`
(`changeset version` + template dependency synchronization + a lockfile sync) to
bump each affected package, write its per-package `CHANGELOG.md`, and update both
workspace and generated-template dependency ranges. A range-crossing bump (for
example, `0.1.x` → `0.2.0`, outside `^0.1.0`) therefore updates generated apps and
module manifests as well as workspace dependents. This PR just sits there,
growing, publishing nothing.

The synchronization also copies the Better Auth range in
`packages/api-client/package.json` to the generated auth module. Dependabot
raises only the API client's range, so run `npm run sync:template-deps` on such a
PR and commit the result. CI runs `npm run check:template-deps`, which lists the
template manifests that differ and changes nothing.

The Version workflow explicitly dispatches CI and
`scripts/e2e-ci.mjs --package-smoke` for the generated branch. Explicit dispatch
is necessary because GitHub suppresses recursive workflow runs for branches
updated with the default `GITHUB_TOKEN`. Packages are published to the local
Verdaccio registry and consumed by a freshly generated app through install,
migration, build, startup, and health checks. The browser feature suite is not
repeated because it already ran on the source PR; the full matrix still runs
nightly and can be dispatched manually.

> The workflow opens that PR with the default `GITHUB_TOKEN`, which needs the
> setting **"Allow GitHub Actions to create and approve pull requests"** ON (org
> Settings → Actions → General → Workflow permissions; repos inherit it). That
> setting also grants Actions the ability to *approve* PRs org-wide, which can
> satisfy required reviews — so keep branch protection on `main` strict (require a
> human review, enable *"Dismiss stale approvals when new commits are pushed"*,
> ideally CODEOWNERS). The Version workflow only **creates** the PR; it never
> approves, and it never publishes. (To keep the org policy locked down instead,
> swap the default token for a scoped `CHANGESETS_TOKEN` secret — a fine-grained
> PAT or GitHub App token with Contents + Pull requests write.)

**3. Cut the release.** When enough has accumulated, a maintainer:
1. Merges the **Version Packages** PR → the version bumps and CHANGELOGs land on
   `main`. Still nothing is published.
2. Optionally updates the curated top-level [`CHANGELOG.md`](../CHANGELOG.md) with
   a human-readable summary of the release (the per-package changelogs hold the
   mechanical detail).
3. Pushes a `vX.Y.Z` tag (conventionally the `@podosoft/podokit` CLI version).
   This triggers [`.github/workflows/release.yml`](../.github/workflows/release.yml),
   which publishes each package at its current `package.json` version to npm
   (skipping any version already on the registry, so it is idempotent). After
   every package succeeds, the same workflow publishes a GitHub Release for the
   existing tag with generated release notes. An existing GitHub Release is also
   skipped, so rerunning the workflow remains safe.

The tag push is the single, explicit publish gate — merging PRs, even the Version
Packages PR, never publishes on its own. A release is complete only when the
Release workflow succeeds, every intended npm version is visible, and
`gh release view vX.Y.Z` resolves to the same tag shown as the latest release on
GitHub. A pushed tag by itself is not a GitHub Release. npm can take about five
minutes after the Release workflow before `npm view <package>@<version>` returns
a new version, so poll it in the background, for example
`until npm view @podosoft/podokit@X.Y.Z version; do sleep 30; done`, instead of
rerunning the workflow.

> **Running `npm run version` locally** (rarely needed — CI maintains the PR): the
> GitHub changelog formatter queries the GitHub API, so set `GITHUB_TOKEN` (e.g.
> `GITHUB_TOKEN=$(gh auth token) npm run version`).
