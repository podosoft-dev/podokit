---
"@podosoft/podokit": patch
---

- `podo update` names every owned file that differs from the new template. A lock written before template hashes were recorded cannot tell a template change from the app's own edit; those files used to appear only in a count ("N owned file(s) differ …"). They are now listed as `review` with the note "differs from this version's template, see podo diff <path>", and applying the update records the template as before.
- `podo dev up` and `podo dev watch` keep the project's gateway route when the attached Compose client ends abnormally (for example, killed) while the project's containers are still running, and say how to stop them (`podo dev down`) or run them without a terminal (`podo dev up -d`). Before, the route was removed and the dev URL failed while the stack kept running.
- The profile image specs ask `/api/health/ready` first and skip with the reason when the app's object storage is not ready, for example when `S3_ENDPOINT` (default `localhost:9000`) reaches another project's MinIO that refuses the app's credentials. Before, they failed with a bare 500. Give each stack on a shared machine its own `S3_ENDPOINT`.
