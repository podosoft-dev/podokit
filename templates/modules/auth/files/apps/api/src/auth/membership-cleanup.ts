import type { SQL } from "bun";

// Better Auth clears the active organization only on the session that leaves, so
// the sessions of a removed member, and the other devices of someone who left,
// kept it. These run after a membership ended (organization-hooks.ts). The users
// stay signed in.

/** Ends what a user's sessions and teams still hold of an organization they are no longer a member of. */
export async function endOrganizationMembership(sql: SQL, userId: string, organizationId: string): Promise<void> {
  // Better Auth removes someone from at most the first 100 teams of the organization.
  await sql`
    DELETE FROM "teamMember"
    WHERE "userId" = ${userId}
      AND "teamId" IN (SELECT t."id" FROM "team" t WHERE t."organizationId" = ${organizationId})
      AND NOT EXISTS (
        SELECT 1 FROM "member" m WHERE m."userId" = ${userId} AND m."organizationId" = ${organizationId}
      )
  `;
  await sql`
    UPDATE "session" SET "activeOrganizationId" = NULL
    WHERE "userId" = ${userId} AND "activeOrganizationId" = ${organizationId}
      AND NOT EXISTS (
        SELECT 1 FROM "member" m WHERE m."userId" = ${userId} AND m."organizationId" = ${organizationId}
      )
  `;
  await endTeamMemberships(sql, userId);
}

/** Clears the active team of a user's sessions when the user is no longer in it. */
export async function endTeamMemberships(sql: SQL, userId: string): Promise<void> {
  await sql`
    UPDATE "session" SET "activeTeamId" = NULL
    WHERE "userId" = ${userId} AND "activeTeamId" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM "teamMember" tm WHERE tm."userId" = ${userId} AND tm."teamId" = "session"."activeTeamId"
      )
  `;
}

/** Clears a deleted organization and its teams from every session. */
export async function endOrganization(sql: SQL, organizationId: string): Promise<void> {
  await sql`UPDATE "session" SET "activeOrganizationId" = NULL WHERE "activeOrganizationId" = ${organizationId}`;
  // The teams are gone with the organization on PostgreSQL. SQLite keeps their
  // rows, because Better Auth's connection does not enforce foreign keys.
  await sql`
    UPDATE "session" SET "activeTeamId" = NULL
    WHERE "activeTeamId" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM "team" t JOIN "organization" o ON o."id" = t."organizationId"
        WHERE t."id" = "session"."activeTeamId"
      )
  `;
}

/** Clears a deleted team from every session. */
export async function endTeam(sql: SQL, teamId: string): Promise<void> {
  await sql`UPDATE "session" SET "activeTeamId" = NULL WHERE "activeTeamId" = ${teamId}`;
}
