import type { MemberChoicesMoreQuery, MemberChoicesMoreQueryVariables, MemberChoicesQuery, MemberFieldsFragment } from "@/generated/graphql/staff";
import { OWNER_ROLE_KEY } from "@/modules/team/rules";
import { t, type MessageKey } from "@/ui/messages";

// Types and rules that the parts of the members page share.

export type Member = MemberFieldsFragment;
export type Choices = MemberChoicesQuery;

/** True if the member is the only active owner: actions that would take the role away are disabled. */
export function isLastOwner(member: Member, members: readonly Member[]): boolean {
  const activeOwner = (candidate: Member) => candidate.role.key === OWNER_ROLE_KEY && candidate.status === "ACTIVE";
  return activeOwner(member) && !members.some((other) => other.id !== member.id && activeOwner(other));
}

/** The one sentence that explains a role, or its name for a role without one. */
export function roleSentence(key: string, name: string): string {
  const messageKey = `roles.${key}` as MessageKey;
  const text = t(messageKey);
  return text === messageKey ? name : text;
}

/** The open locations of the company. The invitation asks for them only if there are several. */
export function openLocations(choices: Pick<Choices, "locations">) {
  return choices.locations.nodes.filter((location) => !location.archivedAt);
}

/** An employee who can be invited: one without a login, or whose login was removed, as the server takes them (#159). */
export function invitable(employee: { membership: { status: string } | null }): boolean {
  return !employee.membership || employee.membership.status === "REMOVED";
}

/**
 * The values of Change role: the member's role and their open locations ticked. An archived location has no box, so
 * it is not ticked and sent again either (#159).
 */
export function roleValues(member: Pick<Member, "role" | "locations">, choices: Pick<Choices, "locations">): { roleId: string; locations: Record<string, boolean> } {
  const open = new Set(openLocations(choices).map((location) => location.id));
  return { roleId: member.role.id, locations: Object.fromEntries(member.locations.filter((location) => open.has(location.id)).map((location) => [location.id, true])) };
}

/**
 * What the invitation and the member actions offer, with every active member and every employee, not only the first
 * 100: an employee further down is linked with ?invite=<id>, and an owner further down is still another owner (#159).
 * Cost: one MemberChoices, and one MemberChoicesMore per further 100 of either list.
 */
export async function allChoices(first: () => Promise<Choices>, more: (variables: MemberChoicesMoreQueryVariables) => Promise<MemberChoicesMoreQuery>): Promise<Choices> {
  const choices = await first();
  let active = choices.active.pageInfo;
  let employees = choices.employees.pageInfo;
  while (active.hasNextPage || employees.hasNextPage) {
    const next = await more({ activeAfter: active.endCursor, employeesAfter: employees.endCursor, active: active.hasNextPage, employees: employees.hasNextPage });
    choices.active.nodes.push(...(next.active?.nodes ?? []));
    active = next.active?.pageInfo ?? { hasNextPage: false, endCursor: null };
    choices.employees.nodes.push(...(next.employees?.nodes ?? []));
    employees = next.employees?.pageInfo ?? { hasNextPage: false, endCursor: null };
  }
  return choices;
}
