import type { Scope, ScopeFilter } from "@/platform/permissions";

// Values of invitations and members: MVP-B4 in docs/milestones/mvp/backend.md.

/** An invitation link works this long; then the timer ends the invitation. Decided in docs/state-machines.md#membership. */
export const INVITATION_DAYS = 7;

/** The key of the owner role. Only an owner can make, change or remove an owner. */
export const OWNER_ROLE_KEY = "owner";

/** Events of the membership workflow that a person with member.manage may send, by status. */
export const MEMBER_EVENTS: Record<string, readonly string[]> = {
  // Sending an open invitation again withdraws it and invites again: the old link stops working.
  invited: ["reinvited", "invitation_revoked"],
  active: ["access_suspended", "member_removed"],
  suspended: ["access_restored", "member_removed"],
  removed: ["reinvited"],
};

/**
 * A member or employee as a range of member.manage or employee.manage sees it. `locations` is "all" for a member of
 * every location, and null for an employee without a login, who has no locations.
 */
export interface MemberReach {
  membershipId: string | null;
  employeeId: string | null;
  locations: readonly string[] | "all" | null;
}

/**
 * The one rule for changing a member or their employee (#128, decided by team in owner's absence): a range of OWN
 * reaches only the person themselves, and a person limited to locations reaches a member only if all of the member's
 * locations are among their own. A member of every location is beyond every limited person.
 */
export function reachesMember(filter: ScopeFilter, target: MemberReach): boolean {
  if (filter.scope === "OWN") {
    const self = filter.membershipId !== null && filter.membershipId === target.membershipId;
    const ownEmployee = filter.employeeId !== null && filter.employeeId === target.employeeId;
    if (!self && !ownEmployee) return false;
  }
  if (filter.locationIds === null || target.locations === null) return true;
  if (target.locations === "all") return false;
  const own = filter.locationIds;
  return target.locations.length > 0 && target.locations.every((locationId) => own.includes(locationId));
}

/** How far each scope reaches, to compare the scopes of two roles. */
const SCOPE_WIDTH: Record<Scope, number> = { OWN: 0, LOCATION: 1, ALL: 2 };

/**
 * Is a role within the rights of the person who gives it (#128)? Each of its permissions must be one the person has,
 * with a scope no wider than theirs. Applies to a person limited to locations; others give any role but the owner's.
 */
export function roleWithinRights(own: ReadonlyMap<string, Scope>, role: readonly { permission: string; scope: string }[]): boolean {
  return role.every((entry) => {
    const mine = own.get(entry.permission);
    const theirs = entry.scope.toUpperCase() as Scope;
    return mine !== undefined && SCOPE_WIDTH[theirs] !== undefined && SCOPE_WIDTH[theirs] <= SCOPE_WIDTH[mine];
  });
}
