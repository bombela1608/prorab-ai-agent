import type { StaffAccess } from "@/platform/permissions";

/** Who does something. The values are those of `actor_type` in the data model. */
export type ActorType = "member" | "customer" | "visitor" | "ai" | "api_key" | "workflow" | "support" | "system";

export interface Actor {
  type: ActorType;
  /** Null for the system and for a visitor without a session. */
  id: string | null;
}

/**
 * What a command knows about its request. It never comes from the input of the request.
 * The sign-in code makes it; tests of commands make it themselves.
 */
export interface RequestContext {
  tenantId: string;
  actor: Actor;
  requestId: string;
  /** The time of the request. Commands use it in place of the clock. */
  now: Date;
  /** Returns true if the actor has the permission. See docs/api/permissions.md. */
  can(permission: string): boolean;
  /** The session of a signed-in login, for the account pages: the list of devices marks it as current. */
  sessionId?: string | null;
  /** The member, role ranges and locations of a signed-in staff member. Missing for the system and in tests of commands. */
  access?: StaffAccess;
  /**
   * Set for a demo session (PILOT-B11): every mutation answers READ_ONLY with `demo`, and the request reads as
   * `app_demo`. `retryAfter` is set once the session sent too many requests in a minute.
   */
  demo?: { retryAfter: number | null };
}
