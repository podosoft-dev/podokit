# Runtime providers

PodoKit keeps application features behind stable database, cache, object
storage, event, and job contracts. A generated project records one active
implementation for each capability in `.podokit/manifest.json` and the managed
`apps/api/src/config/providers.ts` source.

## Choices and defaults

| Capability | Default | Local alternative | Implementation modules |
| --- | --- | --- | --- |
| `database` | `postgres` — PostgreSQL | `sqlite` — embedded database file | Included in `fullstack` and `todo` |
| `cache` | `redis` — shared Redis cache | `memory` — bounded in-process cache | `redis` / `cache-memory` |
| `object-storage` | `s3` — S3-compatible object service | `local` — local filesystem | `object-storage-s3` / `object-storage-local` |
| `events` | `redis` — shared Redis events | `memory` — in-process events | `events-redis` / `events-memory` |
| `jobs` | `bullmq` — Redis queue and separate worker | `local` — database-persistent embedded worker | `bullmq` / `jobs-local` |

For a simple program, prototype, desktop application, or single-process
service, SQLite, memory cache/events, local files, and local jobs avoid running
external PostgreSQL, Redis, and S3 services. Template and provider choices are
independent: use `fullstack` or `todo` with local providers for a lightweight
working app. `base` is a minimal skeleton without the database/module foundation.

Selections can be mixed, for example PostgreSQL with memory cache and local
files. Creation records the choices but does not install all optional modules
or start infrastructure. `provider set --apply` installs its implementation;
feature modules install the implementations of their required capabilities.

Server providers supply shared infrastructure. Memory events,
memory cache, local jobs, and local object storage are designed for one API
process. The deployment planner enforces one API replica when any selected
provider has that constraint and omits unneeded managed dependencies.

## Select providers when creating a project

Only database selection is available as a creation flag. PostgreSQL is the
default; select SQLite explicitly:

```bash
podo create my-app --database sqlite
```

This selects SQLite while retaining Redis cache, S3, Redis events, and BullMQ.
There are no `--cache` or `--storage` creation flags. Configure those providers
after creation. Select the complete local combination before adding features:

```bash
cd my-app
podo provider set cache memory --apply
podo provider set object-storage local --apply
podo provider set events memory --apply
podo provider set jobs local --apply
```

Then run `bun install`, copy `.env.example` to `.env`, and run
`bun run --cwd apps/api migrate:all`. Use host API/web processes to avoid
Docker; the containerized `podo dev watch` workflow still needs it. A full
copyable example is in
[Getting Started](getting-started.md#small-app-with-local-providers).

Each command installs the selected implementation module when it is missing.
Feature modules depend on capabilities instead of concrete infrastructure, so
`podo add file-upload`, `podo add rate-limit`, `podo add sse`, and `podo add
job-progress` compose with the active provider set.

Configure providers before adding features so the CLI installs the intended
dependencies. For example, `file-upload` uses `object-storage-local` when storage
is `local`, and `job-progress` uses `jobs-local`, `events-memory`, and `sse` for
the local combination. Provider commands and `podo add` append settings to
`.env.example`; merge new settings into an existing `.env` yourself.

## Select a provider at startup

`podo provider set` changes the providers the project is built with. One build
can also run with other providers, for example PostgreSQL on a server and SQLite
in a desktop shell: install the module of each provider it may use, then set a
variable per capability when the API starts.

| Capability | Variable | Values |
| --- | --- | --- |
| database | `DATABASE_PROVIDER` | `postgres`, `sqlite` |
| cache | `CACHE_PROVIDER` | `redis`, `memory` |
| object-storage | `OBJECT_STORAGE_PROVIDER` | `s3`, `local` |
| events | `EVENTS_PROVIDER` | `redis`, `memory` |
| jobs | `JOBS_PROVIDER` | `bullmq`, `local` |

```bash
DATABASE_PROVIDER=sqlite SQLITE_PATH=/var/lib/my-app/app.sqlite bun run --cwd apps/api migrate:all
DATABASE_PROVIDER=sqlite SQLITE_PATH=/var/lib/my-app/app.sqlite bun dist/main.js
```

An unknown value, or a provider whose module is not installed, fails startup. So
does a provider that an installed module does not support, such as SQLite with the
blog module, whose migrations need PostgreSQL: the API and the migration commands
stop with the message that `podo add` gives, before they create or write anything.
The managed `apps/api/src/config/module-providers.ts` lists what the installed
modules support; `podo add`, `podo remove` and `podo update` keep it current.
The deployment renderers and `.podokit/manifest.json` keep using the project's
selection, so run migrations with the same variables as the API.
`apps/api/src/config/provider-selection.ts` applies them; the managed
`config/providers.ts` keeps the project's selection.

## Runtime settings

| Provider | Setting | Default behavior |
| --- | --- | --- |
| PostgreSQL | `DATABASE_URL`, or `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Example connects to `localhost:5432`, database/user `podokit`; `DATABASE_URL` takes precedence |
| SQLite | `DATABASE_URL` with a `sqlite:` or `file:` URL, such as `sqlite:data/app.sqlite` (relative to the folder the command runs in) or `sqlite:///var/lib/app.sqlite`, or the file path `SQLITE_PATH` | `./data/podokit.sqlite`; see [accounts in the file that `DATABASE_URL` named before](#accounts-in-the-file-that-database_url-named-before) |
| Redis cache/events | `REDIS_URL`, or `REDIS_HOST`, `REDIS_PORT`, `REDIS_DB`, and optional auth/TLS settings | `localhost:6379`, database `0`; `REDIS_URL` takes precedence |
| Memory cache/events | No external connection | Bounded state held inside the API process |
| S3 | `STORAGE_PROVIDER`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, credentials, `S3_FORCE_PATH_STYLE` | Silo-compatible development settings described below |
| Local files | `LOCAL_STORAGE_PATH` | `./data/files` |
| Local jobs | Selected database and `LOCAL_JOBS_POLL_INTERVAL_MS` | Embedded API worker; polling every `250` ms |

The provider configuration selects the implementation; environment settings
configure its connection or paths. Setting `DATABASE_URL` alone does not change
the recorded database provider.

### PostgreSQL connection pools

The API queries PostgreSQL through one Bun SQL pool. The auth module keeps a
second, `pg` pool for Better Auth. Both read these settings:

| Setting | Default | Effect |
| --- | --- | --- |
| `DB_POOL_MAX` | `20` | Maximum connections in the Bun SQL pool. |
| `DB_AUTH_POOL_MAX` | `10` | Maximum connections in the auth module's pool. |
| `DB_CONNECT_TIMEOUT_MS` | `10000` | How long opening a connection may take. For the auth pool it also bounds the wait for a free connection when the pool is full. |
| `DB_IDLE_TIMEOUT_MS` | `30000` | How long an unused connection stays open. `0` keeps it open. |
| `DB_QUERY_TIMEOUT_MS` | `10000` | How long a query may wait for PostgreSQL to answer. The auth pool fails a slower query, and the Bun SQL pool checks the server, as described below. |

Each API replica can hold `DB_POOL_MAX + DB_AUTH_POOL_MAX` connections, 30 with
the defaults. Multiply that by the API replica count, add a few connections for
the migration job and for administration, and keep the total below the server's
`max_connections`. PostgreSQL defaults to 100, so three replicas with the
defaults already use 90. Lower the pool sizes, raise `max_connections`, or put a
connection pooler such as PgBouncer in front before adding replicas.
`podo deploy doctor` and `podo deploy plan` do this sum for a deployment profile;
see [database connections](deployment.md#database-connections).

Bun SQL queues a query while every connection is busy and does not time out that
wait. While the pool stays full, the readiness check reports the database as down
once `READINESS_CHECK_TIMEOUT_MS` passes. The API answers `503` with the
`DATABASE_UNAVAILABLE` error code and `Retry-After: 1` instead of `500` when
either pool times out opening a connection, when the auth pool has no free
connection in time, and when Bun SQL cannot reach the server or loses the
connection. Better Auth reports a failed query as a bare `500`, so when one of
its endpoints under `/api/auth`, or the session lookup of a protected route,
fails with a server error, the auth module runs `SELECT 1` on its pool and
answers `DATABASE_UNAVAILABLE` when that does not succeed within
`READINESS_CHECK_TIMEOUT_MS`. Other `500` errors stay `500`.

A server that keeps its connections open but stops answering, such as a paused
container, a frozen VM, or a network partition, leaves queries waiting without an
error. `DB_QUERY_TIMEOUT_MS` bounds that wait for both pools.

The auth pool fails any query that gets no answer within `DB_QUERY_TIMEOUT_MS`,
closes that connection instead of returning it to the pool, and opens a new one
for the next query. The auth endpoint then answers `503` with
`DATABASE_UNAVAILABLE` after its `SELECT 1` check.

Bun SQL has no query timeout and cannot close a single pool connection, so the
API watches every query and transaction on the Bun SQL pool instead. When one is
still pending after `DB_QUERY_TIMEOUT_MS`, the API checks whether PostgreSQL
answers `SELECT 1` on a new connection within `READINESS_CHECK_TIMEOUT_MS`. If it
does not, the API opens a new pool and closes the old one, which fails every query
still waiting on it. Those requests answer `503` with `DATABASE_UNAVAILABLE`
about `DB_QUERY_TIMEOUT_MS` plus `READINESS_CHECK_TIMEOUT_MS` after they started,
and the API logs `Dependency connection failed; retrying in the background`.
While the server stays silent, a query on the new pool waits at most
`DB_CONNECT_TIMEOUT_MS` for its connection. Once PostgreSQL answers again,
queries succeed without a restart and the API logs `Dependency connection
restored`. A query on the Bun SQL pool that is only slow, on a server that still
answers, keeps running. A write that was waiting when its query failed may still
be applied if the server resumes.

Migrations and maintenance commands such as `admin:bootstrap` run without the
query timeout, so a long migration is not cut short. Application migrations open
their own TypeORM connection and ignore these settings.

### S3-compatible storage

`object-storage=s3` supports AWS S3 and Silo/MinIO-compatible services through
the same storage contract. The module's development defaults are:

```dotenv
STORAGE_PROVIDER=minio
S3_ENDPOINT=http://localhost:9000
S3_REGION=us-east-1
S3_BUCKET=podokit
S3_FORCE_PATH_STYLE=true
```

The local Compose overlay uses Silo. The `minio` provider value and Compose names
are retained for compatibility. For AWS S3, set `STORAGE_PROVIDER=aws`, remove
`S3_ENDPOINT`, set `S3_FORCE_PATH_STYLE=false`, and provide your bucket, region,
and credentials. See [Object storage modules](modules.md#object-storage-s3).

## Inspect and switch an existing project

```bash
podo provider list
podo provider set database sqlite
podo provider set database sqlite --apply
```

`provider set` is a dry run unless `--apply` is present. It previews the source,
manifest, lockfile, and implementation modules it would add. PodoKit refuses to
replace a provider source that you edited, also one that you took over with
`podo eject`, because the command writes the whole file. Take the edit out with
`podo restore apps/api/src/config/providers.ts` before changing the selection. It
also refuses a provider that an installed module does not work with: `blog` and
`analytics` need `postgres`. The preview stops wherever `--apply` would.

Provider switching changes configuration and code only. It never copies,
transforms, or deletes existing database rows, Redis keys, queued jobs, or
objects. Back up both sides, perform the data migration with a tool appropriate
to those systems, update runtime environment values such as `DATABASE_URL` and
`LOCAL_STORAGE_PATH`, run `migrate:all`, and verify the application before
retiring the previous service.

The previous provider module remains installed but inactive, which makes a
configuration rollback possible. It still type-checks: `PROVIDERS` in
`apps/api/src/config/providers.ts` is typed with every provider name, so a
module's check such as `PROVIDERS.cache !== "memory"` compiles whichever provider
is selected. After the new provider and data have been verified,
`podo remove <old-provider-module>` can remove unused code and package
dependencies. Removal still preserves locally edited files and never deletes
provider data.

## Runtime contracts

`@podosoft/podokit-runtime` exports stable service keys and TypeScript contracts:

- `DATABASE` / `DatabaseProvider`
- `CACHE` / `CacheStore`
- `OBJECT_STORAGE` / `ObjectStore`
- `EVENTS` / `EventBus`
- `JOBS` / `JobQueue`
- `RATE_LIMIT_ROUTES` / `RateLimitRouteRegistry`, registered by the `rate-limit`
  module (see [Route profiles](modules.md#route-profiles))
- `AUDIT_RECORDER` / `AuditRecorderService`, registered by the `audit-log`
  module, so a module can record audit entries without depending on it
  (`services.tryResolve(AUDIT_RECORDER)?.record({ action, actorId, targetType, … })`)

Feature modules resolve these keys from the generated service registry. Provider
modules are the only layer that should import Redis, S3, BullMQ, or local storage
implementation details. Application-owned replacements can use the same
contracts through `apps/api/src/app.extensions.ts`.

### Job options

`JobQueue.enqueue(name, payload, options)` takes `EnqueueOptions`, and both job
providers give each option the same meaning:

| Option | Meaning |
| --- | --- |
| `delayMs` | Milliseconds to wait before the first attempt |
| `attempts` | How many times the job runs before it fails for good; 1 by default |
| `backoff` | `{ type: "fixed" \| "exponential", delayMs }`, the wait before each retry when `attempts` is above 1 |
| `deduplicationKey` | Adds no second job while one with the same key is kept |
| `keepCompleted` | Completed jobs of this name kept after this job completes; 100 by default |
| `keepFailed` | Failed jobs of this name kept after this job fails for the last time; 1000 by default |

A `fixed` backoff waits `delayMs` before every retry; an `exponential` one waits
`delayMs`, then twice, then four times as long (`delayMs * 2 ** (n - 1)` after
attempt `n`). Without a backoff, BullMQ retries at once and the local queue at
its next poll.

```ts
await jobs.enqueue("send-receipt", { orderId }, { attempts: 5, backoff: { type: "exponential", delayMs: 1_000 } });
```

Finished jobs do not stay forever. When a job finishes, the queue keeps the
newest `keepCompleted` completed or `keepFailed` failed jobs of its `name`,
including those a schedule added, and removes older ones by the limits of the
job that finished; 0 removes that job itself and no other job. `get(id)` reads
a recently finished job until enough newer jobs of its name have finished, and
resolves `null` once the job is removed, so a route that enqueues a job per
request does not fill Redis or the database. A negative or fractional limit
rejects, as does a backoff with another type or a negative or fractional
`delayMs`.

`JobQueue.process(name, handler, { concurrency })` runs at most `concurrency`
jobs of that name at once in the process that registered the handler; it must
be a whole number of at least 1. Without it, each provider keeps its earlier
behaviour: BullMQ runs one job of each name at a time, and the local queue runs
one job at a time among all the handlers registered without a concurrency. A
handler registered with one gets slots of its own beside that shared slot.

```ts
await jobs.process("thumbnail", renderThumbnail, { concurrency: 4 });
```

### Repeating jobs

`JobQueue.schedule(id, name, payload, repeat)` adds a `name` job with `payload`
on a schedule and replaces an earlier schedule with the same `id`;
`unschedule(id)` stops it. `repeat` holds exactly one of `cron` (five fields, or
six with seconds first, read in `timezone`, UTC by default) and `everyMs` (at
least 1000). A worker or `process()` handler for `name` runs the jobs, and times
missed while nothing was running are not made up. Register schedules when the
API starts, for example in `app.extensions.ts`:

```ts
export function configureServices(services: ServiceRegistry): void {
  const jobs = services.resolve(JOBS);
  services.onStart(() => jobs.schedule("nightly-report", "report", {}, { cron: "0 3 * * *", timezone: "Asia/Seoul" }));
}
```

The queue keeps its schedules and applies them again whenever its connection is
restored, and `schedule()` resolves while the backend is down. BullMQ stores
them as job schedulers in Redis, so the worker process keeps adding the jobs
while the API is stopped, and every API replica applies the same ids. The local
provider adds each job from a timer in the API process, at multiples of
`everyMs` since the Unix epoch, with a job id made of the schedule id and the
time, so a time is added once even across restarts. An invalid cron expression
or time zone rejects.

A schedule does not keep every run. Its runs follow the limits in
[Job options](#job-options): the queue keeps the newest 100 completed and 1000
failed jobs of its `name`, jobs added with `enqueue()` included, and removes
older ones, so a schedule that runs every second does not add 86,400 jobs a day
to Redis or the database. Set other limits with the fifth argument; 0 removes
the finished run itself and no other job:

```ts
jobs.schedule("heartbeat", "heartbeat", {}, { everyMs: 60_000 }, { keepCompleted: 0, keepFailed: 20 });
```

BullMQ applies the limits as the `removeOnComplete` and `removeOnFail` counts of
each job and of the job scheduler; the local provider stores them with each row
and deletes the same rows from `podokit_job`. A negative or fractional limit
rejects.

### Object storage reads

`ObjectStore.get(key)` resolves `null` for a missing key; otherwise it returns
`size`, `contentType`, `etag`, and `lastModified` with a `ReadableStream` body.
Read the body to the end or cancel it, because a provider may already have the
download open. `stat(key)` returns the same metadata without reading the
content. Provider errors, such as an unreachable bucket, are thrown rather than
reported as a missing object. The S3 provider's `get()` also throws for a missing
bucket; its `stat()` uses a HEAD request, whose 404 cannot tell the two apart.

The S3 provider sends one presigned GET from `get()` and takes the metadata from
its response headers, so the metadata always describes the content that follows
and a missing key resolves `null` before a response has started. Objects up to
2 MiB (`IN_MEMORY_READ_BYTES` from the runtime package) are read into memory
before `get()` resolves, so `objectResponse` keeps their `content-length`.
Larger objects stream from the GET's body, paced by the reader, because Bun's
`S3File.stream()` reads ahead without backpressure and would hold the rest of the
object in memory for a slow client; Bun sends them chunked. Until such a body is
read or cancelled, the GET stays open, and an S3-compatible server may hold back
overwrites of that key meanwhile: Silo waited about 30 seconds and then dropped
the GET. An overwrite during a read never switches the stream to the new content;
at worst the stream fails.

The local provider derives the entity tag from the file's inode, size, and
modification time, and opens files with `O_NOFOLLOW`, checking that the path
still holds the described file. It reads objects up to `IN_MEMORY_READ_BYTES`
whole before `get()` resolves, describing the object again if the file was
replaced meanwhile, so their responses keep `content-length` too. Larger objects
open on the first read and stream in 64 KiB chunks, chunked on the wire; such a
stream fails rather than send a file that was replaced after its metadata was
read.

Serve objects with `objectResponse(request, object, options)` from the runtime
package. It sets `content-type`, `content-length`, `etag`, and `last-modified`,
answers a matching `If-None-Match` with `304` without reading the content, and
accepts a `cacheControl` value and extra headers. Bun keeps that
`content-length` only for a body held in memory or read from a file, such as
`new Blob([bytes]).stream()` or `Bun.file().stream()`. It sends any other
`ReadableStream`, including a `fetch()` response body and the stream of a large
local object, with `Transfer-Encoding: chunked` and drops the length, except
sometimes for a few KiB or less
([oven-sh/bun#10507](https://github.com/oven-sh/bun/issues/10507)). Use
`readObjectBytes(store, key, { maxBytes })` only for small objects you must hold
in memory.

`list(prefix, { cursor, limit })` returns one page of keys that start with
`prefix`, in ascending order, and a `nextCursor` while more keys follow. A page
holds at most `limit` keys (1 to 1000, default 1000); pass `nextCursor` back as
`cursor` for the next page. Neither provider collects the whole bucket or tree:
S3 pages with continuation tokens, and the local provider reads one directory at
a time, skipping directories that sort before the cursor. Treat cursors as
opaque and provider-specific.

### Object storage writes

`ObjectStore.put(key, body)` accepts bytes, a string, a `Blob` (including a
Bun file), a `ReadableStream<Uint8Array>` such as a request body, or an
`AsyncIterable<Uint8Array>`, and neither provider collects a streamed body into
one buffer:

- The local provider writes chunks to a temporary file next to the target and
  renames it into place.
- The S3 provider sends bytes, strings, and blobs up to 8 MiB in one request.
  Anything larger or streamed goes out as a multipart upload in 8 MiB parts,
  two in flight at a time, reusing the part buffers. Against Silo, streaming a
  200 MB body and a 1 GiB body each added about 70 MiB to the process's
  resident memory. A file-backed `Blob` is read in slices, because both Bun's
  S3 write and `Blob.stream()` would read a file into memory ahead of the
  upload.

A body that fails part way abandons the write: the temporary file is removed,
or the multipart upload is aborted, so no partial object appears.

For uploads that span several HTTP requests, such as resumable or chunked
uploads, use the multipart API on the same contract:
`createMultipartUpload(key, { contentType })`, `uploadPart(key, uploadId,
partNumber, body)`, `completeMultipartUpload(key, uploadId, parts)`, and
`abortMultipartUpload(key, uploadId)`. Parts are numbered from 1 to
`MAX_MULTIPART_PARTS` (10,000), and every part except the last needs at least
`MIN_MULTIPART_PART_BYTES` (5 MiB), the S3 rule that the local provider
enforces too, so code tested against local storage behaves the same on S3.
Failures a caller can act on throw `MultipartUploadError` with the code
`UPLOAD_NOT_FOUND`, `INVALID_PART`, or `PART_TOO_SMALL`. See the
[runtime package README](../packages/runtime/README.md#multipart-uploads) for
the full rules.

Provider details:

- **S3**: Bun's `S3Client` has no multipart calls, so the module signs these
  requests itself with AWS Signature Version 4, using the same `S3_*` (or
  `AWS_*`) credentials and endpoint settings. It works with AWS S3 and
  Silo/MinIO-compatible services. S3 needs each part's length before sending
  it, so a part passed as a stream is collected in memory first; pass a
  `Blob` or bytes when you have them, and keep parts to tens of MiB. Unfinished
  uploads keep their parts, and storage charges, until they are aborted: add a
  bucket lifecycle rule with `AbortIncompleteMultipartUpload` (for example
  after one day) on AWS. MinIO-compatible services such as Silo also expire
  stale uploads on their own schedule.
- **Local**: parts live under `LOCAL_STORAGE_PATH/.podokit/multipart/<uploadId>/`.
  Uploads idle longer than `LOCAL_STORAGE_MULTIPART_MAX_AGE` seconds (default
  86400) are removed when a later upload starts.

Bun's own request body limit still applies to each HTTP request. Raise
`API_MAX_REQUEST_BODY_SIZE` or set `apiServerOptions` (see
[API server options](templates.md#api-server-options)) when a single request must
carry more than 128 MiB, or keep requests small with multipart parts.

## Local persistence and backup

SQLite defaults to `./data/podokit.sqlite` (`SQLITE_PATH` moves it when
`DATABASE_URL` is unset); local object storage defaults to
`./data/files`, both relative to the API process's working directory. Commands
using `bun run --cwd apps/api` therefore use `apps/api/data` by default. Set
absolute paths for packaged desktop and production use, and use the same
database path for migrations and the API.
SQLite enables WAL and foreign keys. Back up the database and
local files as one logical snapshot, and include the authentication secret used
to decrypt stored configuration. In-process cache and event state is ephemeral;
the local job queue persists its records in the selected database.

### Accounts in the file that `DATABASE_URL` named before

`migrate:all`, Better Auth, and the API open one file for every `sqlite:` and `file:`
URL. Up to 1.16.1, the first two read some URLs differently: they took
`file:data/app.db` for `/data/app.db`, `file://data/app.db` for `/app.db`,
`file::memory:` for the file `/:memory:`, and a `?` with what follows it for part of the
name. The accounts and the migrated tables
of an app with such a URL are in that file.

Such an app does not start without its accounts after an update. While the file that
the URL names now has no rows in Better Auth's `user` table and the former one has,
`migrate:all` and the API stop with exit code 1 and one line that names both files.
Nothing is written to either file. Do one of these:

- Set `DATABASE_URL` to the former file, such as `file:///data/app.db`, and leave it
  where it is. This is the only way when the URL now names a database in memory.
- Stop the API and move the file, with the `mv` command in that line. It includes the
  `-wal` file, which holds what was committed last.
- When the file that the URL names now already holds something, such as jobs, merge
  the two with the `sqlite3` command in that line. It adds the tables and rows that
  are missing there, and reports an error for each one that is there already. SQLite's
  command-line program is not part of the API image.
- Set `SQLITE_IGNORE_FORMER_FILE=true` to start without those accounts. The setting
  has no effect once the file in use has an account.

The line also comes when the former file exists and cannot be read, for example
because the API ran as another user before.

### SQLite writes one at a time

SQLite lets one connection write at a time, and one API process holds several: the
`DATABASE` service's, Better Auth's, and any the application opens itself. A write
that meets another connection's open transaction gets `SQLITE_BUSY`. PodoKit's
connections then wait on a timer and try again, for up to five seconds, and the
API keeps answering in the meantime. They do not use `PRAGMA busy_timeout`, which
waits by blocking the only thread: a transaction of the same process can never end
during such a wait.

- `database.sql.begin(...)` runs `BEGIN IMMEDIATE`, so it waits before its callback
  starts and nothing inside it is refused. Pass a mode to choose another one, such
  as `sql.begin("deferred", ...)` for a transaction that only reads. Use the default
  or `"immediate"` for one that writes: after a deferred transaction has read, its
  first write is refused at once, without waiting, when another connection has
  written since that read or is writing.
- `query.cancel()` also ends a statement that is still waiting: it is not stored, and
  the query is refused with `ERR_SQLITE_QUERY_CANCELLED`.
- The API puts the file in WAL mode. On a file system without WAL, such as a network
  share, a transaction of another connection that reads during a `COMMIT` makes SQLite
  refuse it. Nothing of the transaction is stored then, and `sql.begin` fails with a
  `SqliteBusyError` that says to begin again.
- Each transaction has a connection of its own, as on PostgreSQL. A statement that
  something else makes on `database.sql` meanwhile, such as another request, is stored
  on its own whatever becomes of the transaction: a read returns at once and sees what
  is committed, and a write waits for the transaction to end.
- **What the callback of `database.sql.begin()` calls on `database.sql` is part of
  the transaction, like what it calls on `tx`.** That includes a function it awaits,
  such as `jobs.enqueue()` with the jobs-local module or `notify()`: it sees the
  transaction's rows, its own are gone after a rollback, and the job starts after the
  commit. A second `database.sql.begin()` in there is a savepoint of the first. A call
  that nobody awaits and that comes after the end of the transaction stands on its own.
  **On PostgreSQL none of this holds**: there such a call uses another connection, does
  not see the transaction's rows, and stays after a rollback. Code that must do the
  same on both uses `tx`, and enqueues and notifies after the transaction.
- Up to eight transactions can be open at once; the next one waits up to five seconds
  for one of them to end. They take over `PRAGMA foreign_keys`, `synchronous`,
  `cache_size`, `temp_store`, and `recursive_triggers` from `database.sql`, but not
  its temporary tables or attached files.
- An in-memory database (`:memory:`, `sqlite::memory:`, `file::memory:`) has a single
  connection, so there every statement on `database.sql` from outside an open
  transaction, reads too, waits for it to end.
- Keep transactions short: do not wait for a request, a file, or a timer inside one.
  Every other write waits for it.
- Do not await a write on `database.sql` or `jobs.enqueue()` inside a transaction of
  another connection, such as [TypeORM's](#a-sqlite-connection-of-your-own). It waits
  for that transaction, which waits for it, and fails after five seconds with
  `SqliteBusyError` (`code` `SQLITE_BUSY`). Make the write after the transaction has
  ended, or through the transaction itself.
- A text with several statements (`sql.unsafe("...; ...")`) and `sql.file()` wait
  for a transaction of `database.sql`, but fail at once when they meet another
  connection's: they are not repeated, because the earlier statements may be stored
  already. Put them in `sql.begin`. A `;` in a quoted text, a quoted name, or a
  comment does not count, nor does one at the end; the ones inside a `CREATE TRIGGER`
  do.

#### A SQLite connection of your own

A connection the application opens itself needs three things, or its writes are lost
whenever they meet a transaction of PodoKit's, such as one that saves the settings:

1. **A busy timeout of 0.** SQLite waits by stopping the thread, so the transaction it
   waits for cannot end: the whole API stands still, and the write is refused after
   that all the same. `bun:sqlite` starts with 0. **TypeORM sets 5,000 ms** unless the
   options of the data source say `timeout: 0`.
   `await dataSource.query("PRAGMA busy_timeout")` shows what a connection has. When a
   connection stops the API during a transaction of `database.sql`, the API logs one
   line that begins with `[database] The API stood still`.
2. **A wait on a timer instead**, from `apps/api/src/database/sqlite-wait.ts`:
   `beginSqliteTransaction` around its `BEGIN IMMEDIATE`, and `whileSqliteBusy` around
   each statement outside a transaction. `beginSqliteTransaction` also lets writes that
   already wait go first. Without it, a loop of transactions on that connection can
   keep them waiting until it ends.
3. **Transactions that keep other requests out.** Whatever runs on a connection while
   it has a transaction open is part of that transaction, and is gone when it is rolled
   back. TypeORM's SQLite drivers give every caller the same connection and the same
   query runner.

With TypeORM's `better-sqlite3` driver over `bun:sqlite`:

<!-- scripts/typeorm-sample.mjs runs this block against scripts/typeorm-sample.spec.ts. -->

```ts
import { DataSource, type DataSourceOptions } from "typeorm";
import { BetterSqlite3Driver } from "typeorm/driver/better-sqlite3/BetterSqlite3Driver.js";
import { BetterSqlite3QueryRunner } from "typeorm/driver/better-sqlite3/BetterSqlite3QueryRunner.js";
import { beginSqliteTransaction, whileSqliteBusy } from "./database/sqlite-wait";

/** Refuses a statement as SQLite does, so that it waits on the timer and is tried again. */
function locked(): Error {
  return Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
}

class Driver extends BetterSqlite3Driver {
  /** The runner whose transaction is open on the connection. */
  transaction?: QueryRunner;
  /** Statements of other runners that have started and not ended. */
  statements = 0;

  /** A runner for each caller, so that a statement says whose it is. */
  override createQueryRunner(): QueryRunner {
    return new QueryRunner(this);
  }
}

class QueryRunner extends BetterSqlite3QueryRunner {
  constructor(private readonly shared: Driver) {
    super(shared);
  }

  override async query(
    text: string,
    parameters?: unknown[],
    structured?: boolean,
  ): ReturnType<BetterSqlite3QueryRunner["query"]> {
    const { shared } = this;
    if (shared.transaction === this) {
      const ends = text === "COMMIT" || text === "ROLLBACK";
      try {
        const result: unknown = await super.query(text, parameters, structured);
        if (ends) shared.transaction = undefined;
        return result;
      } catch (error) {
        // A refused COMMIT leaves the transaction open for the ROLLBACK that follows,
        // which fails when SQLite has ended the transaction by itself.
        if (text === "ROLLBACK") shared.transaction = undefined;
        throw error;
      }
    }
    if (text === "BEGIN TRANSACTION") {
      return beginSqliteTransaction(async () => {
        if (shared.transaction || shared.statements > 0) throw locked();
        shared.transaction = this;
        try {
          return await super.query("BEGIN IMMEDIATE");
        } catch (error) {
          shared.transaction = undefined;
          throw error;
        }
      });
    }
    return whileSqliteBusy(async () => {
      if (shared.transaction) throw locked();
      shared.statements += 1;
      try {
        return await super.query(text, parameters, structured);
      } finally {
        shared.statements -= 1;
      }
    });
  }
}

export function sqliteDataSource(options: Extract<DataSourceOptions, { type: "better-sqlite3" }>): DataSource {
  const source = new DataSource({ ...options, timeout: 0 });
  source.driver = new Driver(source);
  return source;
}
```

Inside `dataSource.transaction(async (manager) => ...)`, use only `manager`: a call on
another repository there waits for the transaction it is in, and fails after five
seconds with `SqliteBusyError`.
