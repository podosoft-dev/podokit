---
"@podosoft/podokit": patch
---

The notifier no longer holds the local job queue for its Telegram update reader and its deliveries. With the jobs-local module, handlers registered without `concurrency` share one slot, and the reader waits on a long poll for about 8 of every 10 seconds, so every other job waited behind it (a job that took 2.0 s took 10.5 s). The reader and the delivery handler are registered with `{ concurrency: 1 }`, a slot each, still one job at a time of their own.

A notification is no longer sent twice because the database refused to store that it was sent, for example while another transaction on SQLite was open for more than five seconds. The delivery job failed then, and its next attempt sent the message again. Now only the record is tried again, for as long as the process lives. A process that stops before it is stored still sends the message once more.

The notifier module is managed: `podo update` brings this to an existing app.
