---
"@podosoft/podokit": patch
---

People who leave an organization no longer keep it as their active organization. Removing a member, leaving, or deleting the organization now clears the active organization and team on every session of the people affected, who stay signed in; before, only the session that left was cleared. Leaving or deleting a team clears the active team. The `ClearStaleActiveOrganizations` migration clears values earlier versions left behind, so run `migrate:all`, and `REQUEST_IDENTITY.activeOrganizationId` returns an organization only while the user is a member.
