---
"@podosoft/podokit": patch
---

The notifier no longer holds the local job queue for its Telegram update reader and its deliveries. With the jobs-local module, handlers registered without `concurrency` share one slot, and the reader waits on a long poll for about 8 of every 10 seconds, so every other job waited behind it (a job that took 2.0 s took 10.5 s). The reader and the delivery handler are registered with `{ concurrency: 1 }`, a slot each, still one job at a time of their own.

A notification is no longer sent twice because the database refused to store that it was sent, for example while another transaction on SQLite was open for more than five seconds. The delivery job failed then, and its next attempt sent the message again. Now only the record is tried again, for as long as the process lives. A process that stops before it is stored still sends the message once more.

`notify()` stores the deliveries of one notification together, and queues them after that. They were stored one by one: when the database refused one of them, `notify()` failed, a caller that tried again reached the targets before it a second time, and the ones stored first were sent as well after half an hour. Now nothing is stored when `notify()` fails.

The notifier module is managed: `podo update` brings this to an existing app.
