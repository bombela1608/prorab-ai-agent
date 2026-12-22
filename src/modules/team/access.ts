import type { Prisma } from "@/generated/prisma/client";
import type { RequestContext } from "@/platform/context";
import { canOf, type MemberShown, type Scope, type StaffAccess } from "@/platform/permissions";
import { asSystem, findCompany, withTenant } from "@/platform/tenancy";
import { cookieValue } from "@/platform/auth/request";
import { accountContext } from "@/modules/identity/graphql";
import { LAST_SEEN_STEP_MINUTES, SESSION_COOKIE } from "@/modules/identity/rules";
import { sessionIn, sessionOfToken, type CurrentSession } from "@/modules/identity/sessions";
import { MINUTE_MS } from "@/platform/time/units";
import { slugOfAddress } from "@/platform/company-address";

// Who a signed-in login is inside one company. Role and membership are read on every request, without a cache, so
// removing or suspending a member ends their access with the next request. See MVP-B4.

/** What the access of a member is read from: the membership with its role ranges, its employee, its locations. */
export const MEMBER_ACCESS = {
  id: true,
  userId: true,
  isOwner: true,
  allLocations: true,
  role: { select: { permissions: { select: { permission: true, scope: true } } } },
  employees: { select: { id: true }, take: 1 },
  locations: { select: { locationId: true } },
} satisfies Prisma.MembershipSelect;

/** The access of a membership read with MEMBER_ACCESS. */
export function accessOf(membership: Prisma.MembershipGetPayload<{ select: typeof MEMBER_ACCESS }>, userId: string): StaffAccess {
  return {
    userId,
    membershipId: membership.id,
    employeeId: membership.employees[0]?.id ?? null,
    isOwner: membership.isOwner,
    scopes: new Map(membership.role.permissions.map((entry) => [entry.permission, entry.scope.toUpperCase() as Scope])),
    locationIds: membership.allLocations ? null : membership.locations.map((entry) => entry.locationId),
  };
}

/**
 * The access of a login in a company, or null if the login is not an active member there. Saves when the member last
 * opened the company, at most every LAST_SEEN_STEP_MINUTES, as the session does (#258).
 * Cost: one company transaction with short queries: the membership with its role and ranges, its employee, its
 * locations and the name of its login, which the shell shows (#359); and an update at most every few minutes.
 */
export async function staffAccess(tenantId: string, userId: string, now: Date = new Date(), options: { readOnly?: boolean } = {}): Promise<StaffAccess | null> {
  const readOnly = options.readOnly === true;
  return withTenant(tenantId, async (tx) => {
    const membership = await tx.membership.findFirst({ where: { userId, status: "active" }, select: MEMBER_ACCESS_SHOWN });
    if (!membership) return null;
    // A demo session reads as app_demo and writes nothing, not even the time of use (PILOT-B11).
    if (!readOnly && (!membership.lastSeenAt || now.getTime() - membership.lastSeenAt.getTime() >= LAST_SEEN_STEP_MINUTES * MINUTE_MS)) {
      // A note of use, like the session's: no command, no version, no history.
      await tx.membership.update({ where: { id: membership.id }, data: { lastSeenAt: now } });
    }
    return { ...accessOf(membership, userId), member: memberShownOf(membership) };
  }, { readOnly });
}

/**
 * MEMBER_ACCESS with what the shell shows of the member (#359): the same queries, a few more columns. The permissions
 * in the order of readMe, the employee and the name as membershipOf in queries.ts takes them.
 */
const MEMBER_ACCESS_SHOWN = {
  ...MEMBER_ACCESS,
  lastSeenAt: true,
  email: true,
  status: true,
  role: { select: { id: true, key: true, name: true, permissions: { select: { permission: true, scope: true }, orderBy: { permission: "asc" } } } },
  employees: { select: { id: true, fullName: true }, take: 1 },
  user: { select: { fullName: true } },
} satisfies Prisma.MembershipSelect;

function memberShownOf(membership: Prisma.MembershipGetPayload<{ select: typeof MEMBER_ACCESS_SHOWN }>): MemberShown {
  return {
    name: membership.employees[0]?.fullName ?? membership.user?.fullName ?? membership.email,
    email: membership.email,
    status: membership.status.toUpperCase(),
    role: {
      id: membership.role.id,
      key: membership.role.key,
      name: membership.role.name,
      permissions: membership.role.permissions.map((entry) => ({ permission: entry.permission, scope: entry.scope.toUpperCase() })),
    },
  };
}

/** The status of a company in which its members work as usual. */
const ACTIVE = "active";
/** A company asked to be deleted: its members may still read, so nothing new is made while it waits (#114). */
const CLOSING = "closing";
/** The end of a permission that only reads. */
const READ_SUFFIX = ".read";

/**
 * The access of a member in a company in `closing`: the same ranges, but only of permissions that read. Writes, upload
 * links and invitations are refused, so the purge finds nothing new (#114, decided by team in owner's absence).
 */
export function readOnly(access: StaffAccess): StaffAccess {
  return { ...access, scopes: new Map([...access.scopes].filter(([permission]) => permission.endsWith(READ_SUFFIX))) };
}

/** The request context of a member. */
export function staffContext(tenantId: string, access: StaffAccess, requestId: string, sessionId: string | null): RequestContext {
  return { tenantId, actor: { type: "member", id: access.membershipId }, requestId, now: new Date(), can: canOf(access.scopes), sessionId, access };
}

/**
 * The context of a login in the company of `slug`, or null if the company is unknown, not open to its staff, or the
 * login is not an active member. An unknown company and one without access look the same. A company in `closing` is
 * read only; `purging` and `deleted` answer "Not found", as docs/multi-tenancy.md#life-of-a-company says (#114).
 * Cost: one query by slug and staffAccess.
 */
export async function staffContextOf(slug: string, session: { id: string; userId: string } | null, requestId: string): Promise<RequestContext | null> {
  if (!session) return null;
  const company = await findCompany(slug);
  if (!company || (company.status !== ACTIVE && company.status !== CLOSING)) return null;
  const access = await staffAccess(company.id, session.userId);
  if (!access) return null;
  return staffContext(company.id, company.status === CLOSING ? readOnly(access) : access, requestId, session.id);
}

/**
 * The session of a cookie and the context of its login in the company of `slug`, as sessionOfToken and staffContextOf
 * decide them, with the same checks. The session and the company are read in one system transaction (#359).
 * `session` is null when nobody is signed in; `context` is null when the company is unknown or closed to the login.
 * Cost: one system transaction (the session, its login, the company by slug) and staffAccess.
 */
export async function staffOfToken(
  token: string | null | undefined,
  slug: string,
  requestId: string,
  now: Date = new Date(),
): Promise<{ session: CurrentSession | null; context: RequestContext | null }> {
  if (!token) return { session: null, context: null };
  const found = await asSystem(async (tx) => {
    const session = await sessionIn(tx, token, now);
    if (!session) return null;
    const company = await tx.tenant.findUnique({ where: { slug }, select: { id: true, status: true, isDemo: true } });
    return { session, company };
  });
  if (!found) return { session: null, context: null };
  const { session, company } = found;
  if (!company || (company.status !== ACTIVE && company.status !== CLOSING)) return { session, context: null };
  // A demo session reaches only the demo company: every other address answers as an unknown one (PILOT-B11).
  if (session.demo && !company.isDemo) return { session, context: null };
  const access = await staffAccess(company.id, session.userId, now, { readOnly: session.demo !== undefined });
  if (!access) return { session, context: null };
  const context = staffContext(company.id, company.status === CLOSING ? readOnly(access) : access, requestId, session.id);
  return { session, context: session.demo ? { ...context, demo: session.demo } : context };
}

/**
 * Finds the member of a request to /t/{slug}/graphql from the session cookie. A signed-in login without access to the
 * company gets a context without company and rights, so the endpoint answers NOT_FOUND rather than UNAUTHENTICATED.
 * Cost: staffOfToken.
 */
export async function authenticateStaff(request: Request): Promise<RequestContext | null> {
  const token = cookieValue(request, SESSION_COOKIE);
  const slug = slugOfAddress(request.url);
  if (!slug) return accountContext(await sessionOfToken(token), "");
  const { session, context } = await staffOfToken(token, slug, "");
  return context ?? accountContext(session, "");
}
