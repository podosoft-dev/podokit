---
"@podosoft/podokit": patch
---

The `jobs-local` queue no longer runs a job again because its end could not be stored. When the write that records a finished job was refused, or the clean-up of older jobs after it, the queue took the job for failed: it ran again while it had attempts left, and was recorded as failed otherwise. A failed job whose record was refused ran once more after a minute, also with `attempts: 1`.

The queue now tries to store the end of a job again until that works, at growing intervals of up to ten seconds, and says so once on stderr. The job keeps its slot and its heartbeat meanwhile, and a process no longer takes a job it still holds for one that a stopped process left.

Jobs still run at least once, not at most once: when the process stops after the work and before the record, the job runs again as before. Keep handlers idempotent.

This applies to SQLite and PostgreSQL. The files are managed: `podo update` brings this to an existing app.
