/** Who does something. The values are those of `actor_type` in the data model. */
export type ActorType = "member" | "customer" | "visitor" | "ai" | "api_key" | "workflow" | "support" | "system";

export interface Actor {
  type: ActorType;
  /** Null for the system and for a visitor without a session. */
  id: string | null;
}

/**
 * What a command knows about its request. It never comes from the input of the request.
 * Until MVP-B4 tests make it themselves; from then on the sign-in code makes it.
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
}
