---
"@podosoft/podokit": minor
---

`migrate:all` and Better Auth open the same SQLite file as the API for every `sqlite:` and `file:` URL in `DATABASE_URL`. They refused `sqlite:app.db`, and took `file:data/app.db` for `/data/app.db`, `file://data/app.db` for `/app.db`, and `file::memory:` for the file `/:memory:`, while the API opened `data/app.db` in the current folder and an in-memory database. They also counted a `?` and what follows it towards the file's name, and failed at a `%` that starts no code, such as in `file:///data/100%.db`.

URLs of the form `sqlite:///path/app.db` and `file:///path/app.db`, `:memory:`, and `SQLITE_PATH` mean what they did.

An app whose accounts are in the file that only `migrate:all` and Better Auth opened does not start without them after the update. With `file:data/app.db`, for example, a server that may write to `/data` kept them in `/data/app.db`. While the file that the URL names now has no accounts, `migrate:all` and the API stop with one line that names both files and the command that moves the former one, or merges it into a file that already holds something. To leave it where it is, set `DATABASE_URL=file:///data/app.db`. To start without those accounts, set `SQLITE_IGNORE_FORMER_FILE=true`, which `.env.example` lists. They stop as well when that file exists and cannot be read. Nothing is moved, merged, or created by itself, and an app without such a file sees no difference.

The files are managed: `podo update` brings this to an existing app.
