import type { RequestContext } from "@/platform/context";
import { AppError } from "@/platform/errors";
import type { Scope } from "./roles";

export { ROLE_NAMES, roleKey, systemRoles, type RoleName, type Scope } from "./roles";

// Rights of a person inside a company. See "Access inside a company" in docs/multi-tenancy.md and
// docs/api/permissions.md. RLS separates companies; these functions separate the people of one company.

/** What the sign-in code knows about a member in one company. It is read from the database on every request. */
export interface StaffAccess {
  userId: string;
  membershipId: string;
  /** The employee of the member, if one is linked. "Own" visits and shifts are those of this employee. */
  employeeId: string | null;
  isOwner: boolean;
  /** The range of each permission of the role. A missing permission is not granted. */
  scopes: ReadonlyMap<string, Scope>;
  /** The locations the member is limited to, or null for every location. Applies on top of the range of the role. */
  locationIds: readonly string[] | null;
  /**
   * What the shell shows of the member, read with the access in the same query, so `me` of every page needs no read of
   * its own (#359). Absent where the access was made another way, as in tests and the mock.
   */
  member?: MemberShown;
}

/** The fields of `me` that the shell of every page asks for (src/app/t/[slug]/shell.graphql). */
export interface MemberShown {
  name: string;
  email: string;
  /** As the schema writes it: ACTIVE. */
  status: string;
  role: { id: string; key: string; name: string; permissions: readonly { permission: string; scope: string }[] };
}

/**
 * The people and places a record belongs to. Each story that adds a record says what "own" means for it, as in
 * MVP-B4: a visit belongs to the employee assigned to it, a lead to its owner, and so on.
 */
export interface RecordReach {
  /** Memberships that own the record, such as the owner of a lead or the creator of an order. */
  memberships?: readonly (string | null)[];
  /** Employees that the record belongs to, such as the employee of a visit, or the employee record itself. */
  employees?: readonly (string | null)[];
  /** Locations of the record. Null or missing: the record has no location, or it can be at every location. */
  locations?: readonly string[] | null;
}

/** The range of a list for one person and permission. Lists turn it into their query. */
export interface ScopeFilter {
  scope: Scope;
  membershipId: string | null;
  employeeId: string | null;
  /** Null: every location. */
  locationIds: readonly string[] | null;
}

/** Ends the request with FORBIDDEN unless the person has the permission. */
function require(context: RequestContext, permission: string): void {
  if (!context.can(permission)) throw new AppError("FORBIDDEN", `The permission ${permission} is missing.`);
}

/**
 * The range of a permission. Contexts without StaffAccess, such as the system and tests of commands, have the range ALL.
 * Ends the request with FORBIDDEN if the permission is missing.
 */
export function scopeFilter(context: RequestContext, permission: string): ScopeFilter {
  require(context, permission);
  const access = context.access;
  if (!access) return { scope: "ALL", membershipId: null, employeeId: null, locationIds: null };
  return {
    scope: access.scopes.get(permission) ?? "ALL",
    membershipId: access.membershipId,
    employeeId: access.employeeId,
    locationIds: access.locationIds,
  };
}

/**
 * May the person use the permission, on this record if one is given? Without the permission the request ends with
 * FORBIDDEN. A record outside the range returns false, and the caller answers "not found", so the record stays unknown.
 */
export function authorize(context: RequestContext, permission: string, record?: RecordReach): boolean {
  const filter = scopeFilter(context, permission);
  if (!record) return true;
  return inRange(filter, record);
}

/** Is the record inside the range of the filter? */
export function inRange(filter: ScopeFilter, record: RecordReach): boolean {
  if (filter.scope === "OWN") {
    const ownMembership = filter.membershipId !== null && (record.memberships ?? []).includes(filter.membershipId);
    const ownEmployee = filter.employeeId !== null && (record.employees ?? []).includes(filter.employeeId);
    if (!ownMembership && !ownEmployee) return false;
  }
  if (filter.locationIds === null || !record.locations) return true;
  return record.locations.some((location) => filter.locationIds!.includes(location));
}

/** Builds `can` of a request context from the ranges of a role. */
export function canOf(scopes: ReadonlyMap<string, Scope>): (permission: string) => boolean {
  return (permission) => scopes.has(permission);
}
