---
"@podosoft/podokit": minor
---

Signed-in users manage their teams without the admin console. While the Teams setting is on, `/teams` lists the teams a person is in or manages and `/teams/[id]` shows the members: team managers add and remove them, organization managers also choose the team's managers, and anyone can leave. The account menu links there, and the Teams dialog on `/admin/organizations` can choose team managers too.

An update adds the new pages under `routes/teams`; an app that already has its own `/teams` route keeps its files and should review the two managed loads next to them. The invitation page now leads people who are not administrators to `/teams`, or to `/` while teams are off, instead of the admin console they cannot open. That page is application-owned, so an existing app keeps its own: see `podo diff "apps/web/src/routes/(app)/accept-invitation/[id]/+page.svelte"`.
