---
"@podosoft/podokit": patch
---

`migrate:all` and Better Auth open the same SQLite file as the API for every `sqlite:` and `file:` URL in `DATABASE_URL`. They refused `sqlite:app.db`, and took `file:data/app.db` for `/data/app.db` and `file::memory:` for the file `/:memory:`, while the API opened `data/app.db` in the current folder and an in-memory database. They also counted a `?` and what follows it towards the file's name.

URLs of the form `sqlite:///path/app.db` and `file:///path/app.db`, `:memory:`, and `SQLITE_PATH` mean what they did. With `file:data/app.db`, a server that may write to `/data` kept the accounts in `/data/app.db`: move that file to the folder the API runs in before you update.

The files are managed: `podo update` brings this to an existing app.
