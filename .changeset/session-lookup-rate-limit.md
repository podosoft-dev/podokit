---
"@podosoft/podokit": patch
---

- A page whose session or site-settings lookup was rate-limited now answers `429` with the wait the API gave (`Retry-After`, or Better Auth's `X-Retry-After`; 1 second when neither is sent), as the app's fallback page `src/error.html` (the page the other hook failures use, with "Too many requests. Try again in N seconds.") or a JSON error for page data, instead of `503 Service temporarily unavailable`. An outage, or a lookup that fails for another reason, still answers `503`.
- Better Auth's own limiter (on in production, per client address and path, 100 requests per 10 s) no longer counts `GET /api/auth/get-session`. The session read behind every page was limited twice, and the inner limit was per address: people behind one NAT or proxy shared 100 page loads per 10 seconds. It is now counted only by the rate-limit module's runtime budget, per signed-in user. Better Auth's stricter rules for sign-in, sign-up, password and email paths are unchanged. The change is in the generated `apps/api/src/auth/auth.ts` (`rateLimit.customRules`).
- `docs/modules.md` states what a page costs from the runtime budget and what Better Auth limits; `tests/ui/request-budget.ui.spec.ts` checks the cost, with a proxied read (`/api/auth/list-accounts`) that does not need a fresh sign-in, so it also passes when a run reuses an older session (`--no-deps`).
