import { Elysia, t } from "elysia";
import type { AuthService } from "./auth.service";
import type { TeamCandidate, TeamMemberView, TeamService, TeamView } from "./org-teams";

export interface TeamRouteOptions {
  auth: Pick<AuthService, "requireSession">;
  /** Throws while organizations or teams are turned off. */
  assertEnabled: () => Promise<void>;
  teams: TeamService;
}

const idSchema = t.String({ minLength: 1, maxLength: 255 });
const personSchema = t.Object({ teamId: idSchema, userId: idSchema });

/** The caller's teams and their members. Every route needs a session and answers 404 while teams are off. */
export function teamRoutes({ auth, assertEnabled, teams }: TeamRouteOptions) {
  const callerOf = async (request: Request): Promise<string> => {
    await assertEnabled();
    return (await auth.requireSession(request)).user.id;
  };

  return new Elysia({ name: "podokit.auth.teams" })
    .get("/account/teams", async ({ request }): Promise<TeamView[]> => teams.list(await callerOf(request)), {
      detail: {
        tags: ["account"],
        summary: "List your teams",
        description: "The teams you are in, and every team of the organizations you manage, with what you may do in each.",
      },
    })
    .get("/account/team-members", async ({ request, query }): Promise<TeamMemberView[]> =>
      teams.members(await callerOf(request), query.organizationId, query.teamId), {
      query: t.Object({ organizationId: idSchema, teamId: idSchema }),
      detail: { tags: ["account"], summary: "List the members of an organization team" },
    })
    .get("/account/team-candidates", async ({ request, query }): Promise<TeamCandidate[]> =>
      teams.candidates(await callerOf(request), query.teamId, query.search ?? ""), {
      query: t.Object({ teamId: idSchema, search: t.Optional(t.String({ maxLength: 255 })) }),
      detail: {
        tags: ["account"],
        summary: "Find organization members to add to a team",
        description: "Members of the team's organization who are not in the team, by part of their name or email. " +
          "Needs to manage the team.",
      },
    })
    .post("/account/team-member", async ({ request, body, set }): Promise<TeamMemberView> => {
      const member = await teams.add(await callerOf(request), body);
      set.status = 201;
      return member;
    }, {
      body: personSchema,
      detail: {
        tags: ["account"],
        summary: "Add an organization member to a team",
        description: "Needs to manage the team, as an owner, admin, or manager of the organization or as a manager of the team.",
      },
    })
    .delete("/account/team-member", async ({ request, query, set }): Promise<void> => {
      await teams.remove(await callerOf(request), query);
      set.status = 204;
    }, {
      query: personSchema,
      detail: {
        tags: ["account"],
        summary: "Remove a team member, or leave a team",
        description: "A team manager removes ordinary members; removing a manager needs an organization role that manages teams. " +
          "Name yourself to leave.",
      },
    })
    .put("/account/team-manager", async ({ request, body }): Promise<TeamMemberView> => {
      const { manager, ...person } = body;
      return teams.setManager(await callerOf(request), person, manager);
    }, {
      body: t.Object({ teamId: idSchema, userId: idSchema, manager: t.Boolean() }),
      detail: {
        tags: ["account"],
        summary: "Choose or dismiss a team manager",
        description: "Needs an organization role that manages teams. The person must be in the team.",
      },
    });
}
