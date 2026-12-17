// Values of invitations and members: MVP-B4 in docs/milestones/mvp/backend.md.

/** An invitation link works this long; then the timer ends the invitation. Decided in docs/state-machines.md#membership. */
export const INVITATION_DAYS = 7;

/** The key of the owner role. Only an owner can make, change or remove an owner. */
export const OWNER_ROLE_KEY = "owner";
