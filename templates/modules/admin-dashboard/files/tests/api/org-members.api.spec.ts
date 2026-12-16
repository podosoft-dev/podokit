import type { APIRequestContext, APIResponse } from "@playwright/test";
import { ADMIN } from "../helpers/accounts";
import { expect, test } from "../helpers/disposable-users";

const base = process.env.E2E_BASE_URL ?? "http://localhost:5001";
const PASSWORD = "Podokit3e-Str0ng!pw";

type Playwright = { request: { newContext: (options: object) => Promise<APIRequestContext> } };

async function signedIn(playwright: Playwright, email: string, password = PASSWORD): Promise<APIRequestContext> {
  const ctx = await playwright.request.newContext({ baseURL: base, extraHTTPHeaders: { origin: base } });
  const res = await ctx.post("/api/auth/sign-in/email", { data: { email, password } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return ctx;
}

async function organizationsEnabled(admin: APIRequestContext): Promise<boolean> {
  return Boolean((await (await admin.get("/api/account/capabilities")).json())?.organization);
}

async function createOrganization(owner: APIRequestContext, label: string): Promise<string> {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const res = await owner.post("/api/auth/organization/create", { data: { name: `${label} ${stamp}`, slug: `${label}-${stamp}` } });
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()).id as string;
}

function addMember(caller: APIRequestContext, organizationId: string, userId: string, role: string): Promise<APIResponse> {
  return caller.post("/api/account/org-member", { data: { organizationId, userId, role } });
}

async function refusal(response: APIResponse): Promise<{ status: number; code: string | undefined }> {
  const body = (await response.json()) as { error?: { code?: string } };
  return { status: response.status(), code: body.error?.code };
}

async function memberRoles(member: APIRequestContext, organizationId: string): Promise<Record<string, string>> {
  const res = await member.get(`/api/auth/organization/get-full-organization?organizationId=${organizationId}`);
  expect(res.ok(), await res.text()).toBeTruthy();
  const { members } = (await res.json()) as { members: Array<{ userId: string; role: string }> };
  return Object.fromEntries(members.map((entry) => [entry.userId, entry.role]));
}

test("only members who may create members add one, and only an owner makes an owner", async ({ playwright, disposableUsers }) => {
  test.slow();
  const admin = await signedIn(playwright, ADMIN.email, ADMIN.password);
  test.skip(!(await organizationsEnabled(admin)), "organizations not enabled");
  const stamp = Date.now();
  const email = (name: string): string => `org-${name}-${stamp}@example.com`;
  const ids: Record<string, string> = {};
  for (const name of ["outsider", "manager", "member", "target"]) {
    ids[name] = await disposableUsers.create({ email: email(name), password: PASSWORD });
  }
  const organizationId = await createOrganization(admin, "members");
  const [outsider, manager, member] = await Promise.all(["outsider", "manager", "member"].map((name) => signedIn(playwright, email(name))));

  try {
    // Someone who only knows the organization's id learns nothing and joins nothing.
    const notFound = { status: 404, code: "ORGANIZATION_NOT_FOUND" };
    expect(await refusal(await addMember(outsider!, organizationId, ids.outsider!, "owner"))).toEqual(notFound);
    expect(await refusal(await addMember(outsider!, organizationId, ids.target!, "member"))).toEqual(notFound);
    expect(await refusal(await addMember(outsider!, "no-such-organization", ids.outsider!, "owner"))).toEqual(notFound);

    expect((await addMember(admin, organizationId, ids.manager!, "manager")).status()).toBe(201);
    expect((await addMember(admin, organizationId, ids.member!, "member")).status()).toBe(201);

    const forbidden = { status: 403, code: "ORGANIZATION_FORBIDDEN" };
    expect(await refusal(await addMember(member!, organizationId, ids.target!, "member"))).toEqual(forbidden);
    for (const role of ["owner", "member,owner", " owner "]) {
      expect(await refusal(await addMember(manager!, organizationId, ids.target!, role))).toEqual(forbidden);
    }
    for (const role of ["superuser", "member,superuser", " , "]) {
      expect(await refusal(await addMember(admin, organizationId, ids.target!, role))).toEqual({ status: 400, code: "ORGANIZATION_ROLE_INVALID" });
    }
    const roles = await memberRoles(admin, organizationId);
    expect(Object.keys(roles)).toHaveLength(3);
    expect(roles[ids.outsider!]).toBeUndefined();

    expect((await addMember(manager!, organizationId, ids.target!, "member")).status()).toBe(201);
    expect((await addMember(admin, organizationId, ids.outsider!, "owner")).status()).toBe(201);
    expect((await memberRoles(admin, organizationId))[ids.outsider!]).toBe("owner");
  } finally {
    await admin.post("/api/auth/organization/delete", { data: { organizationId } });
    await Promise.all([admin, outsider!, manager!, member!].map((ctx) => ctx.dispose()));
  }
});
