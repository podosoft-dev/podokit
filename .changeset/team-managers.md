---
"@podosoft/podokit": minor
---

Add team managers. An owner, admin, or manager of an organization can choose members of a team as its managers; a team manager adds organization members to that team and removes its ordinary members, and anyone can leave a team. New routes serve the caller's teams (`GET /account/teams`), people to add (`GET /account/team-candidates`), and the changes (`POST` and `DELETE /account/team-member`, `PUT /account/team-manager`), and `GET /account/team-members` now reports who manages the team. `MEMBERSHIPS` answers `canManageTeam` and reports `team-manager-changed`. Run `migrate:all` to create the `team_manager` table. All of it stays off with the Teams setting.
