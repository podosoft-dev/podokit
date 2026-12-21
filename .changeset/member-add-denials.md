---
"@podosoft/podokit": patch
---

Apps that require a signed-in person to add organization and team members can set `memberAddDenials` in `tests/helpers/app-paths.ts`. The API key specs check the exact refusals and repeat the requests as the owner. By default, the specs still require a write key to work inside its own organization.
