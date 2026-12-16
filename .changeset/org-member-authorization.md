---
"@podosoft/podokit": patch
---

`POST /account/org-member` now checks the caller's role in the organization before it adds a member. The role must allow creating members (owner, admin, or manager), and only an owner can add another owner. Someone outside the organization gets 404 `ORGANIZATION_NOT_FOUND`, a member without the permission 403 `ORGANIZATION_FORBIDDEN`, and an unknown role 400 `ORGANIZATION_ROLE_INVALID`. The route also answers 404 while the Organizations setting is off. Update apps that use organizations.
