import type { MemberChoicesQuery, MemberFieldsFragment } from "@/generated/graphql/staff";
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
