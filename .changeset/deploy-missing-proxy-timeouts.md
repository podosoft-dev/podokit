---
"@podosoft/podokit": minor
---

`podo deploy` stops with an error when the project has the web server's source (or its files in `.podokit/files.lock`) but `apps/web/src/lib/server/proxy-timeouts.ts` is missing. Before, it took the missing file for "no deadlines" and rendered `CONNECTION_IDLE_TIMEOUT` and `API_IDLE_TIMEOUT` of 35 seconds, which a web server with a longer `/api` wait refuses to start with. The error names the file and the ways out: run the command in the project's own folder, restore the file, or set both idle timeouts in `runtimeConfig`. A project without the web server, one whose web server was generated before the file existed (PodoKit 1.4.2 or older), and one whose file lists no entries deploy as before.
