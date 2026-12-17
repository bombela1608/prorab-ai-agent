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
