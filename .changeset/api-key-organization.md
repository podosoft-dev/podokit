---
"@podosoft/podokit": minor
---

A personal API key made while an organization is active now works only in that organization. A request that names another one, by id, slug, team, invitation, or member, gets 403 `API_KEY_FORBIDDEN` with reason `organization`, and lists of the user's organizations, teams, and keys hold only the key's own. The account page shows each key's organization, and says before creating a key which one it will be limited to.

**Keys that already exist follow the same rule after the update.** A key whose `organizationId` is set (`GET /account/api-keys`) stops working in its user's other organizations; make one key per organization, or one while no organization is active, which has no such limit.

`AuthService.requireOrganization(request, organizationId)` applies the rule in application routes. Routes that take an organization id and check only the user's role should call it.
