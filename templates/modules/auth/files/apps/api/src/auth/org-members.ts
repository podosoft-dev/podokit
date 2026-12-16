import type { SQL } from "bun";
import { parseRoles } from "better-auth/plugins";
import { AppException } from "@podosoft/podokit-contracts";
import { orgRoles } from "./org-permissions";

export const ORGANIZATION_NOT_FOUND = "ORGANIZATION_NOT_FOUND" as const;
export const ORGANIZATION_FORBIDDEN = "ORGANIZATION_FORBIDDEN" as const;
export const ORGANIZATION_ROLE_INVALID = "ORGANIZATION_ROLE_INVALID" as const;
export const ORGANIZATIONS_DISABLED = "ORGANIZATIONS_DISABLED" as const;

export type OrganizationRole = keyof typeof orgRoles;

const OWNER: OrganizationRole = "owner";

export function assertOrganizationsEnabled(flags: { organization: boolean }): void {
  if (!flags.organization) throw new AppException(ORGANIZATIONS_DISABLED, "This feature is disabled.", 404);
}

/** The role names in a stored or submitted role value, such as `"manager,member"`. */
export function organizationRoleNames(value: string | null | undefined): string[] {
  return parseRoles(value ?? "").split(",").filter(Boolean);
}

function isOrganizationRole(name: string): name is OrganizationRole {
  return Object.hasOwn(orgRoles, name);
}

type OrganizationPermissions = Parameters<(typeof orgRoles)["owner"]["authorize"]>[0];

/** Whether any of a member's roles has every one of the permissions. */
export function organizationRolesAllow(roles: readonly string[], permissions: OrganizationPermissions): boolean {
  return roles.some((name) => isOrganizationRole(name) && orgRoles[name].authorize(permissions).success);
}

/** A user's roles in an organization, or null when they are not a member of it. */
export async function readOrganizationRoles(sql: SQL, userId: string, organizationId: string): Promise<string[] | null> {
  const [member] = await sql<Array<{ role: string | null }>>`
    SELECT "role" FROM "member" WHERE "organizationId" = ${organizationId} AND "userId" = ${userId}
  `;
  return member ? organizationRoleNames(member.role) : null;
}

/**
 * Checks that a caller may add a member with `role` to an organization, and
 * returns the role to store. Better Auth's `addMember` is a server-only call
 * that checks no permission of its own, so every route that uses it must call
 * this first. The rules are those of Better Auth's invitations: the caller's
 * role must allow creating members, and only an owner makes another owner. To
 * someone outside the organization it answers as if the organization did not
 * exist.
 */
export async function authorizeMemberAddition(
  sql: SQL,
  callerId: string,
  organizationId: string,
  role: string,
): Promise<string> {
  const caller = await readOrganizationRoles(sql, callerId, organizationId);
  if (!caller) throw new AppException(ORGANIZATION_NOT_FOUND, "Organization not found", 404);
  if (!organizationRolesAllow(caller, { member: ["create"] })) {
    throw new AppException(ORGANIZATION_FORBIDDEN, "Your role in this organization does not allow this", 403);
  }
  const roles = organizationRoleNames(role);
  if (roles.length === 0 || !roles.every(isOrganizationRole)) {
    throw new AppException(ORGANIZATION_ROLE_INVALID, `A role must be one of ${Object.keys(orgRoles).join(", ")}`, 400);
  }
  if (roles.includes(OWNER) && !caller.includes(OWNER)) {
    throw new AppException(ORGANIZATION_FORBIDDEN, "Only an owner can make another owner", 403);
  }
  return roles.join(",");
}

/** The names an audit entry about a member shows. */
export async function readMemberNames(
  sql: SQL,
  userId: string,
  organizationId: string,
): Promise<{ email: string | null; organization: string | null }> {
  const [row] = await sql<Array<{ email: string; organization: string }>>`
    SELECT u."email", o."name" AS "organization"
    FROM "member" m
    JOIN "user" u ON u."id" = m."userId"
    JOIN "organization" o ON o."id" = m."organizationId"
    WHERE m."userId" = ${userId} AND m."organizationId" = ${organizationId}
  `;
  return row ?? { email: null, organization: null };
}
