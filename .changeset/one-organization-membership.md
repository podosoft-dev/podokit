---
"@podosoft/podokit": patch
---

An organization holds one membership per person, so removing someone or changing their role covers all of it. A unique index on `member` enforces this; run `migrate:all`. Where a person had several memberships the migration keeps the one with the highest role, so look at them before you update: `SELECT "organizationId", "userId", count(*) FROM "member" GROUP BY "organizationId", "userId" HAVING count(*) > 1`. An open invitation is canceled when its recipient joins another way, is removed, or leaves, and when the person who sent it may no longer invite to that role.
