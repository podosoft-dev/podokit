import type { SQL } from "bun";
import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import type { OrganizationOptions } from "better-auth/plugins";
import { endOrganization, endOrganizationMembership, endTeam, endTeamMemberships } from "./membership-cleanup";
import type { MembershipChange } from "./memberships";

type OrganizationHooks = NonNullable<OrganizationOptions["organizationHooks"]>;

export interface OrganizationMembershipOptions {
  /** The application's database. */
  database: () => SQL;
  /** Receives every membership change once, after it was stored. */
  changed: (change: MembershipChange) => void;
}

/** The result of `/organization/leave`: the membership that ended. */
function endedMembership(value: unknown): { userId: string; organizationId: string } | null {
  if (typeof value !== "object" || value === null || value instanceof Error) return null;
  const { userId, organizationId } = value as { userId?: unknown; organizationId?: unknown };
  return typeof userId === "string" && typeof organizationId === "string" ? { userId, organizationId } : null;
}

/** The teams an invitation was for, stored as a comma-separated list. */
function invitedTeams(invitation: { teamId?: string | null }): string[] {
  return (invitation.teamId ?? "").split(",").map((id) => id.trim()).filter(Boolean);
}

/**
 * What the application does when Better Auth changes a membership: sessions stop
 * acting in an organization or team their user left, and `changed` is told.
 * `organizationHooks` covers everything except leaving an organization, which
 * has no hook of its own, so the plugin covers that.
 *
 * The change is already stored when this runs, so a cleanup that fails is logged
 * and the request succeeds. `REQUEST_IDENTITY` checks memberships on its own.
 */
export function organizationMembership(
  { database, changed }: OrganizationMembershipOptions,
): { organizationHooks: OrganizationHooks; plugin: BetterAuthPlugin } {
  const ended = async (change: MembershipChange, cleanup: (sql: SQL) => Promise<void>): Promise<void> => {
    try {
      await cleanup(database());
    } catch (error) {
      console.error(`[auth] could not clear sessions after ${change.kind}:`, error instanceof Error ? error.message : error);
    }
    changed(change);
  };
  const memberRemoved = (userId: string, organizationId: string): Promise<void> =>
    ended({ kind: "member-removed", organizationId, userId }, (sql) => endOrganizationMembership(sql, userId, organizationId));

  // Adding someone who is in the team already stores nothing, but Better Auth
  // runs the hook all the same, with the team object the one before it got.
  const alreadyIn = new WeakSet<object>();

  return {
    organizationHooks: {
      // Also runs for the creator of a new organization.
      afterAddMember: async ({ member }) =>
        changed({ kind: "member-added", organizationId: member.organizationId, userId: member.userId }),
      afterAcceptInvitation: async ({ invitation, member }) => {
        const { organizationId, userId } = member;
        changed({ kind: "member-added", organizationId, userId });
        for (const teamId of invitedTeams(invitation)) changed({ kind: "team-member-added", organizationId, teamId, userId });
      },
      afterUpdateMemberRole: async ({ member, previousRole }) => {
        if (member.role === previousRole) return;
        changed({ kind: "member-role-changed", organizationId: member.organizationId, userId: member.userId });
      },
      afterRemoveMember: ({ member }) => memberRemoved(member.userId, member.organizationId),
      afterDeleteOrganization: ({ organization }) =>
        ended({ kind: "organization-deleted", organizationId: organization.id }, (sql) => endOrganization(sql, organization.id)),
      beforeAddTeamMember: async ({ teamMember, team }) => {
        try {
          const rows = await database()`
            SELECT "id" FROM "teamMember" WHERE "teamId" = ${teamMember.teamId} AND "userId" = ${teamMember.userId}
          `;
          if (rows.length > 0) alreadyIn.add(team);
        } catch {
          // Listeners then hear about a change that may not be one.
        }
      },
      afterAddTeamMember: async ({ teamMember, team, organization }) => {
        if (alreadyIn.has(team)) return;
        changed({ kind: "team-member-added", organizationId: organization.id, teamId: teamMember.teamId, userId: teamMember.userId });
      },
      afterRemoveTeamMember: ({ teamMember, organization }) =>
        ended(
          { kind: "team-member-removed", organizationId: organization.id, teamId: teamMember.teamId, userId: teamMember.userId },
          (sql) => endTeamMemberships(sql, teamMember.userId),
        ),
      afterDeleteTeam: ({ team, organization }) =>
        ended({ kind: "team-deleted", organizationId: organization.id, teamId: team.id }, (sql) => endTeam(sql, team.id)),
    },
    plugin: {
      id: "podokit-organization-leave",
      hooks: {
        after: [
          {
            matcher: (context) => context.path === "/organization/leave",
            handler: createAuthMiddleware(async (ctx) => {
              const left = endedMembership(ctx.context.returned);
              if (left) await memberRemoved(left.userId, left.organizationId);
            }),
          },
        ],
      },
    },
  };
}
