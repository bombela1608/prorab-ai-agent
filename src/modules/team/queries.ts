import type { RequestContext } from "@/platform/context";
import type { Prisma } from "@/generated/prisma/client";
import type { Transaction } from "@/platform/db";
import { AppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { scopeFilter, type MemberShown, type ScopeFilter } from "@/platform/permissions";
import { INVITATION_EXPIRED } from "@/platform/transitions";
import { withTenant } from "@/platform/tenancy";
import { MEMBER_EVENTS, reachesMember } from "./rules";
import { pageCursor, pageSize } from "@/platform/paging";

// Reads of members, roles and employees for docs/api/graphql/staff/01-mvp.graphql. Each returns plain objects in the
// shape of the schema, so the fields resolve by name.

const MEMBERSHIP_INCLUDE = {
  role: { include: { permissions: { orderBy: { permission: "asc" } } } },
  locations: { include: { location: true }, orderBy: { location: { name: "asc" } } },
  employees: { take: 1 },
  user: { select: { fullName: true } },
} satisfies Prisma.MembershipInclude;

type MembershipRow = Prisma.MembershipGetPayload<{ include: typeof MEMBERSHIP_INCLUDE }>;
type RoleRow = MembershipRow["role"];
type EmployeeRow = MembershipRow["employees"][number];

const day = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);

/** A role in the shape of the schema. */
export function roleOf(role: RoleRow) {
  return { ...role, permissions: role.permissions.map((entry) => ({ permission: entry.permission, scope: entry.scope.toUpperCase() })) };
}

function employeeOf(employee: EmployeeRow, membership: ReturnType<typeof membershipOf> | null) {
  return { ...employee, hiredOn: day(employee.hiredOn), leftOn: day(employee.leftOn), membership };
}

/** A membership in the shape of the schema. Its name is that of its employee, else of its login, else its email. */
function membershipOf(row: MembershipRow, context: RequestContext, ends: ReadonlyMap<string, Date> = new Map()) {
  const employee = row.employees[0] ?? null;
  const membership: Record<string, unknown> = {
    ...row,
    name: employee?.fullName ?? row.user?.fullName ?? row.email,
    role: roleOf(row.role),
    locations: row.allLocations ? [] : row.locations.map((entry) => entry.location),
    status: row.status.toUpperCase(),
    allowedEvents: mayChange(context, row) ? (MEMBER_EVENTS[row.status] ?? []) : [],
    invitationExpiresAt: row.status === "invited" ? (ends.get(row.id) ?? null) : null,
  };
  membership.employee = employee && employeeOf(employee, membership as ReturnType<typeof membershipOf>);
  return membership;
}

/**
 * May the person send the events of this member? The same rules as the commands (#128): the range of member.manage by
 * reachesMember, and only an owner acts on an owner. So no action is offered that the server would refuse as unknown.
 */
function mayChange(context: RequestContext, row: MembershipRow): boolean {
  if (!context.can("member.manage")) return false;
  if (row.isOwner && context.access && !context.access.isOwner) return false;
  const locations = row.allLocations ? ("all" as const) : row.locations.map((entry) => entry.locationId);
  return reachesMember(scopeFilter(context, "member.manage"), { membershipId: row.id, employeeId: null, locations });
}

/**
 * The members a person sees in the range of member.read (#128, decided by team in owner's absence): a range of OWN
 * shows only themselves, and a person limited to locations sees the members who share one of their locations,
 * members of every location included.
 */
function membersInRange(context: RequestContext): Prisma.MembershipWhereInput {
  if (!context.can("member.read")) return {};
  const filter = scopeFilter(context, "member.read");
  const conditions: Prisma.MembershipWhereInput[] = [];
  if (filter.scope === "OWN") conditions.push({ id: filter.membershipId ?? "00000000-0000-0000-0000-000000000000" });
  if (filter.locationIds !== null) conditions.push({ OR: [{ allLocations: true }, { locations: { some: { locationId: { in: [...filter.locationIds] } } } }] });
  return { AND: conditions };
}

/** When the open invitations of these members end: the time of the newest invitation timer of each. */
async function invitationEnds(tx: Transaction, rows: readonly { id: string; status: string }[]): Promise<Map<string, Date>> {
  const ids = rows.filter((row) => row.status === "invited").map((row) => row.id);
  if (ids.length === 0) return new Map();
  const timers = await tx.timer.findMany({
    where: { entityType: "membership", entityId: { in: ids }, event: INVITATION_EXPIRED, doneAt: null },
    orderBy: { createdAt: "asc" },
    select: { entityId: true, fireAt: true },
  });
  return new Map(timers.map((timer) => [timer.entityId, timer.fireAt]));
}

/** One page by a Prisma cursor: the id of the last record of the page before. */
async function page<Row extends { id: string }>(
  first: number,
  after: string | null,
  find: (args: { take: number; cursor?: { id: string }; skip?: number }) => Promise<Row[]>,
) {
  const rows = await find({ take: first + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });
  const nodes = rows.slice(0, first);
  return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null } };
}

/** The membership of the signed-in person: `me`. */
export async function readMe(context: RequestContext) {
  scopeFilter(context, "self.read");
  const membershipId = context.access?.membershipId;
  if (!membershipId) throw new AppError("NOT_FOUND", "No membership in this company.");
  return membershipById(context, membershipId, {});
}

/** The fields of Membership that need the whole record; `me` of the shell reads it only when one of them is asked. */
const MEMBERSHIP_READ_FIELDS = ["createdAt", "updatedAt", "version", "locations", "allowedEvents", "employee", "lastSeenAt", "invitationExpiresAt"] as const;
/** The same for Role. */
const ROLE_READ_FIELDS = ["createdAt", "updatedAt", "version", "isSystem"] as const;

/** `known` with a getter for each of `fields` that takes the value from `load`, read only when GraphQL asks for it. */
function withLater(known: Record<string, unknown>, fields: readonly string[], load: () => Promise<Record<string, unknown>>) {
  for (const field of fields) Object.defineProperty(known, field, { enumerable: true, get: () => load().then((full) => full[field]) });
  return known;
}

/**
 * `me` from what the sign-in check of the request read with the access (MemberShown), with no read of its own: the shell
 * of every page asks only for these fields (#359). A field beyond them reads the whole membership once, through `load`,
 * which is readMe.
 */
export function shownMe(membershipId: string, member: MemberShown, load: () => Promise<Record<string, unknown>>) {
  const role = withLater({ ...member.role, permissions: member.role.permissions.map((entry) => ({ ...entry })) }, ROLE_READ_FIELDS, () =>
    load().then((full) => full.role as Record<string, unknown>),
  );
  return withLater({ id: membershipId, name: member.name, email: member.email, status: member.status, role }, MEMBERSHIP_READ_FIELDS, load);
}

/** One membership in the range of member.read, or NOT_FOUND. */
export async function readMembership(context: RequestContext, id: string) {
  return membershipById(context, id, membersInRange(context));
}

async function membershipById(context: RequestContext, id: string, range: Prisma.MembershipWhereInput) {
  const found = await withTenant(context.tenantId, async (tx) => {
    const row = await tx.membership.findFirst({ where: { AND: [{ id }, range] }, include: MEMBERSHIP_INCLUDE });
    return row && { row, ends: await invitationEnds(tx, [row]) };
  });
  if (!found) throw new AppError("NOT_FOUND", "No member has this id.");
  return membershipOf(found.row, context, found.ends);
}

/** `members`: without a status every member who is not removed, the oldest first. */
export async function readMembers(context: RequestContext, args: Record<string, unknown>) {
  scopeFilter(context, "member.read");
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  const search = typeof args.search === "string" ? args.search.trim() : "";
  const where: Prisma.MembershipWhereInput = {
    ...membersInRange(context),
    status: typeof args.status === "string" ? args.status.toLowerCase() : { not: "removed" },
    ...(search
      ? {
          OR: [
            { email: { contains: search, mode: "insensitive" } },
            { employees: { some: { fullName: { contains: search, mode: "insensitive" } } } },
            { user: { fullName: { contains: search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  return withTenant(context.tenantId, async (tx) => {
    const result = await page(first, after, (options) => tx.membership.findMany({ where, include: MEMBERSHIP_INCLUDE, orderBy: [{ createdAt: "asc" }, { id: "asc" }], ...options }));
    const ends = await invitationEnds(tx, result.nodes);
    return { ...result, nodes: result.nodes.map((row) => membershipOf(row, context, ends)), totalCount: await tx.membership.count({ where }) };
  });
}

/** `roles`: the roles of the company in the order they were made, owner first. */
export async function readRoles(context: RequestContext) {
  scopeFilter(context, "member.read");
  const roles = await withTenant(context.tenantId, (tx) =>
    tx.role.findMany({ include: { permissions: { orderBy: { permission: "asc" } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
  );
  return roles.map(roleOf);
}

/**
 * Employees in a range: "own" is the person's own employee. A member limited to locations sees the employees who can
 * work there: those without a login, those whose member works everywhere, and those limited to one of these locations.
 */
export function employeesInRange(filter: ScopeFilter, locationIds: readonly string[] | null = filter.locationIds): Prisma.EmployeeWhereInput {
  const conditions: Prisma.EmployeeWhereInput[] = [];
  if (filter.scope === "OWN") conditions.push({ id: filter.employeeId ?? "00000000-0000-0000-0000-000000000000" });
  if (filter.locationIds !== null) conditions.push(atLocations(filter.locationIds));
  if (locationIds !== null && locationIds !== filter.locationIds) conditions.push(atLocations(locationIds));
  return { AND: conditions };
}

function atLocations(locationIds: readonly string[]): Prisma.EmployeeWhereInput {
  return {
    OR: [{ membershipId: null }, { membership: { allLocations: true } }, { membership: { locations: { some: { locationId: { in: [...locationIds] } } } } }],
  };
}

const EMPLOYEE_INCLUDE = { membership: { include: { ...MEMBERSHIP_INCLUDE, employees: { take: 1 } } } } satisfies Prisma.EmployeeInclude;

function employeeWithMembership(row: Prisma.EmployeeGetPayload<{ include: typeof EMPLOYEE_INCLUDE }>, context: RequestContext) {
  const { membership, ...employee } = row;
  return employeeOf(employee, membership ? membershipOf(membership, context) : null);
}

/** `employees`: by name, in the range of employee.read. */
export async function readEmployees(context: RequestContext, args: Record<string, unknown>) {
  const filter = scopeFilter(context, "employee.read");
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  const locationId = args.locationId == null ? null : String(args.locationId);
  if (locationId !== null && !isUuid(locationId)) throw new AppError("VALIDATION", "The location id is not valid.");
  const search = typeof args.search === "string" ? args.search.trim() : "";
  const where: Prisma.EmployeeWhereInput = {
    AND: [
      employeesInRange(filter, locationId ? [locationId] : filter.locationIds),
      search
        ? { OR: [{ fullName: { contains: search, mode: "insensitive" } }, { position: { contains: search, mode: "insensitive" } }] }
        : {},
    ],
  };
  return withTenant(context.tenantId, async (tx) => {
    const result = await page(first, after, (options) => tx.employee.findMany({ where, include: EMPLOYEE_INCLUDE, orderBy: [{ fullName: "asc" }, { id: "asc" }], ...options }));
    return { ...result, nodes: result.nodes.map((row) => employeeWithMembership(row, context)), totalCount: await tx.employee.count({ where }) };
  });
}

/** One employee in the shape of the schema. */
export async function readEmployee(tx: Transaction, context: RequestContext, id: string) {
  const row = await tx.employee.findUnique({ where: { id }, include: EMPLOYEE_INCLUDE });
  return row && employeeWithMembership(row, context);
}

/** An employee named by another record. Its member is read when an operation asks for it (see employeesByIds). */
export type NamedEmployee = Omit<ReturnType<typeof employeeOf>, "membership"> & { readonly membership: Promise<ReturnType<typeof membershipOf> | null> };

/**
 * Employees by id in the shape of the schema, such as the employees of visits and payments. Most pages ask for their
 * names only, so the member behind each one, with its role, permissions and locations, is read only when a query asks
 * for `membership`: then for all of them at once, in a transaction of its own (#359).
 * Cost: one query; one more transaction if `membership` is asked for.
 */
export async function employeesByIds(tx: Transaction, context: RequestContext, ids: readonly string[]): Promise<Map<string, NamedEmployee>> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Map();
  const rows = await tx.employee.findMany({ where: { id: { in: wanted } } });
  let members: Promise<Map<string, ReturnType<typeof membershipOf>>> | null = null;
  const membersOfAll = () =>
    (members ??= withTenant(context.tenantId, (next) =>
      membershipsByIds(
        next,
        context,
        rows.map((row) => row.membershipId),
      ),
    ));
  return new Map(
    rows.map((row) => {
      const shaped = { ...row, hiredOn: day(row.hiredOn), leftOn: day(row.leftOn) };
      // The resolver of Employee.membership reads this property; the getter runs only then.
      const named = Object.defineProperty(shaped, "membership", {
        enumerable: true,
        get: () => (row.membershipId ? membersOfAll().then((found) => found.get(row.membershipId!) ?? null) : Promise.resolve(null)),
      });
      return [row.id, named as typeof shaped as NamedEmployee];
    }),
  );
}

/** Memberships by id in the shape of the schema, such as the owners of leads and customers. Cost: one query. */
export async function membershipsByIds(tx: Transaction, context: RequestContext, ids: readonly (string | null)[]): Promise<Map<string, ReturnType<typeof membershipOf>>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (wanted.length === 0) return new Map();
  const rows = await tx.membership.findMany({ where: { id: { in: wanted } }, include: MEMBERSHIP_INCLUDE });
  return new Map(rows.map((row) => [row.id, membershipOf(row, context)]));
}

/** The names of members as people see them: their employee, else their login, else their email. Cost: one query. */
export async function memberNames(tx: Transaction, ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null && isUuid(id)))];
  if (wanted.length === 0) return new Map();
  const rows = await tx.membership.findMany({ where: { id: { in: wanted } }, select: { id: true, email: true, employees: { select: { fullName: true }, take: 1 }, user: { select: { fullName: true } } } });
  return new Map(rows.map((row) => [row.id, row.employees[0]?.fullName ?? row.user?.fullName ?? row.email]));
}
