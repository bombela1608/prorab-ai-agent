import { TERMS_VERSION } from "@/app/terms/version";
import { createWorkspace } from "@/modules/company/workspace";
import { SESSION_COOKIE } from "@/modules/identity/rules";
import { startSession } from "@/modules/identity/sessions";
import { staffAccess, staffContext } from "@/modules/team/access";
import type { RequestContext } from "@/platform/context";
import type { Database } from "@/platform/db";
import { accountGraphQL, staffGraphQL } from "@/platform/graphql/endpoints";
import { newId } from "@/platform/ids";
import { asSystem, withTenant } from "@/platform/tenancy";
import type { CommandScope } from "@/platform/commands";
import { created, MEMBERSHIP, mustTransition } from "@/platform/transitions";
import { noteCompany } from "./company-log";

// Companies, logins and members for tests of MVP-B4 and later stories. The rows that a test needs as a starting point
// are written with the owner connection; everything under test goes through the real code.

export const APP = "http://localhost:3000";

export const uniqueEmail = (name: string) => `${name}-${newId()}@test.example`;

export interface TestLogin {
  userId: string;
  email: string;
  fullName: string;
  /** The session token of the cookie. */
  cookie: string;
}

/** A verified login with a session. */
export async function createLogin(owner: Database, fullName: string, email = uniqueEmail(fullName.split(" ")[0].toLowerCase())): Promise<TestLogin> {
  const userId = newId();
  await owner.appUser.create({ data: { id: userId, email, fullName, emailVerifiedAt: new Date() } });
  const cookie = await asSystem((tx) => startSession(tx, userId, "Test", null, new Date()));
  return { userId, email, fullName, cookie };
}

/** A company made by the founder through createWorkspace, as sign-up does it. */
export async function createStaffCompany(owner: Database, founder: TestLogin): Promise<{ id: string; slug: string }> {
  const slug = `team-${newId().slice(-12)}`;
  const { errors } = await createWorkspace(
    { userId: founder.userId, email: founder.email, fullName: founder.fullName, ip: null },
    {
      legalName: `Company ${slug}`,
      slug,
      industry: "other",
      country: "US",
      timeZone: "America/Chicago",
      currency: "USD",
      acceptedTermsVersion: TERMS_VERSION,
      invitationCode: process.env.SIGN_UP_CODE,
      address: { line1: "1 State St", city: "Chicago", region: "IL", postalCode: "60601", country: "US" },
    },
  );
  if (errors.length > 0) throw new Error(`The test company was not made: ${JSON.stringify(errors)}`);
  const tenant = await owner.tenant.findUniqueOrThrow({ where: { slug }, select: { id: true } });
  await noteCompany(tenant.id);
  return { id: tenant.id, slug };
}

/** Makes the login an active member with a role, and an employee, with the history of an accepted invitation. */
export async function addMember(
  owner: Database,
  tenantId: string,
  login: TestLogin,
  roleKey: string,
  options: { locationIds?: string[] } = {},
): Promise<{ membershipId: string; employeeId: string }> {
  const role = await owner.role.findUniqueOrThrow({ where: { tenantId_key: { tenantId, key: roleKey } } });
  const membershipId = newId();
  const employeeId = newId();
  const limited = (options.locationIds ?? []).length > 0;
  await withTenant(tenantId, async (tx) => {
    const scope: CommandScope = { tx, tenantId, actor: { type: "system", id: null }, requestId: newId(), now: new Date(), can: () => true };
    await tx.membership.create({
      data: { id: membershipId, tenantId, userId: login.userId, email: login.email, roleId: role.id, status: MEMBERSHIP.initial, isOwner: roleKey === "owner", allLocations: !limited },
    });
    await created(scope, { workflow: MEMBERSHIP, id: membershipId });
    await mustTransition(scope, { workflow: MEMBERSHIP, id: membershipId }, "invitation_accepted");
    for (const locationId of options.locationIds ?? []) {
      await tx.membershipLocation.create({ data: { id: newId(), tenantId, membershipId, locationId } });
    }
    await tx.employee.create({ data: { id: employeeId, tenantId, membershipId, fullName: login.fullName } });
  });
  return { membershipId, employeeId };
}

/** The request context of a login in a company, as the endpoint makes it. */
export async function contextOf(tenantId: string, login: TestLogin): Promise<RequestContext> {
  const access = await staffAccess(tenantId, login.userId);
  if (!access) throw new Error("The login is not an active member of the company.");
  return staffContext(tenantId, access, newId(), null);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers are checked field by field in each test
export type Answer = { data?: Record<string, any> | null; errors?: { message: string; extensions?: { code?: string } }[] };

function graphQLRequest(url: string, cookie: string | null, query: string, variables: Record<string, unknown>, key: string = newId()): Request {
  const headers: Record<string, string> = { "content-type": "application/json", "idempotency-key": key };
  if (cookie) headers.cookie = `${SESSION_COOKIE}=${cookie}`;
  return new Request(url, { method: "POST", headers, body: JSON.stringify({ query, variables }) });
}

/** An operation on /t/{slug}/graphql with the session cookie, as a page sends it. A retry passes the same key. */
export async function staff(slug: string, cookie: string | null, query: string, variables: Record<string, unknown> = {}, key?: string): Promise<Answer> {
  return (await (await staffGraphQL(graphQLRequest(`${APP}/t/${slug}/graphql`, cookie, query, variables, key))).json()) as Answer;
}

/** An operation on /account/graphql with the session cookie, or without one. */
export async function account(cookie: string | null, query: string, variables: Record<string, unknown> = {}): Promise<Answer> {
  return (await (await accountGraphQL(graphQLRequest(`${APP}/account/graphql`, cookie, query, variables))).json()) as Answer;
}
