---
"@podosoft/podokit": patch
---

Update the local and Redis job providers to cron-parser 5. Use BullMQ 6 with an explicit ioredis driver so the worker and API can keep scheduling jobs. Applications using BullMQ directly should move legacy repeatable jobs to Job Schedulers before upgrading.
