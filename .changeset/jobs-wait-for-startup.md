---
"@podosoft/podokit": patch
---

The `jobs-local` queue no longer fails a job while the app is still starting. It began to poll before the start hooks of the modules had run, and those register most handlers (the notifier's, job-progress's, the ones your own modules add in `services.onStart()`). When a hook before them was slow, a job left by the last process was claimed too early: with `attempts: 1` it failed for good with `No handler is registered for job ...`, with more attempts it lost one.

Such a job now waits, without losing an attempt, until its handler is registered or every start hook has finished. Jobs whose handler is registered already run during the start as before, also in the shared slot. A job whose name has no handler by the end of the start still fails with the same message, and so does one that is claimed before a handler registered later than that.

This applies to SQLite and PostgreSQL. The files are managed: `podo update` brings this to an existing app.
