import type { SQL } from "bun";
import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import type { OrganizationOptions } from "better-auth/plugins";

type OrganizationHooks = NonNullable<OrganizationOptions["organizationHooks"]>;

/** Runs `cleanup` after a membership ended. */
type Cleanup = (description: string, cleanup: (sql: SQL) => Promise<void>) => Promise<void>;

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

/** The result of `/organization/leave`: the membership that ended. */
function endedMembership(value: unknown): { userId: string; organizationId: string } | null {
  if (typeof value !== "object" || value === null || value instanceof Error) return null;
  const { userId, organizationId } = value as { userId?: unknown; organizationId?: unknown };
  return typeof userId === "string" && typeof organizationId === "string" ? { userId, organizationId } : null;
}

/**
 * Keeps sessions from acting in an organization or team their user has left.
 * Better Auth clears the active organization only on the session that leaves,
 * so a removed member, and the other devices of someone who left, kept it. The
 * users stay signed in. `organizationHooks` covers removals and deletions, and
 * the plugin covers leaving, which has no hook of its own.
 *
 * The membership has already ended when this runs, so a failure is logged and
 * the request succeeds. `REQUEST_IDENTITY` checks the membership on its own.
 */
export function membershipCleanup(database: () => SQL): { organizationHooks: OrganizationHooks; plugin: BetterAuthPlugin } {
  const run: Cleanup = async (description, cleanup) => {
    try {
      await cleanup(database());
    } catch (error) {
      console.error(`[auth] could not clear sessions after ${description}:`, error instanceof Error ? error.message : error);
    }
  };
  return {
    organizationHooks: {
      afterRemoveMember: ({ member }) =>
        run("a member was removed", (sql) => endOrganizationMembership(sql, member.userId, member.organizationId)),
      afterDeleteOrganization: ({ organization }) =>
        run("an organization was deleted", (sql) => endOrganization(sql, organization.id)),
      afterRemoveTeamMember: ({ teamMember }) =>
        run("a team member was removed", (sql) => endTeamMemberships(sql, teamMember.userId)),
      afterDeleteTeam: ({ team }) => run("a team was deleted", (sql) => endTeam(sql, team.id)),
    },
    plugin: {
      id: "podokit-organization-leave",
      hooks: {
        after: [
          {
            matcher: (context) => context.path === "/organization/leave",
            handler: createAuthMiddleware(async (ctx) => {
              const left = endedMembership(ctx.context.returned);
              if (!left) return;
              await run("a member left", (sql) => endOrganizationMembership(sql, left.userId, left.organizationId));
            }),
          },
        ],
      },
    },
  };
}
