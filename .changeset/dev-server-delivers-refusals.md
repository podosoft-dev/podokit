---
"@podosoft/podokit": patch
---

`vite dev` answers a request with a body that the `/api` proxy refuses itself, as the built server does: `503 BACKEND_UNAVAILABLE` while the API does not run, and `413 PAYLOAD_TOO_LARGE` above the body limit. Under Bun the browser got an empty `200` or no answer at all, so a sign-up form failed without a message. The proxy cancelled the body it would not read, which makes SvelteKit's development server close the connection before the answer is sent. It leaves the body alone now; the built server does the same as before. The file is managed: `podo update` brings this to an existing app.
