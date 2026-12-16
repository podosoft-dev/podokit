---
"@podosoft/podokit": minor
---

Add a `MEMBERSHIPS` service for application code that grants access by organization or team. It answers from the database which roles a user has in an organization and which teams they are in, and `onChange` reports every membership change once: members and team members added or removed, roles changed, and teams or organizations deleted. With an events provider, listeners also hear about changes made on other replicas.
