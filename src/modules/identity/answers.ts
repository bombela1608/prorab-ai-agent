import type { SignInStatus } from "./rules";

// Answers of the REST sign-in API under /auth, as in docs/api/openapi.yaml. The server and the mock give the same ones.

/** An error of one field, as FieldError in openapi.yaml. */
export interface FieldError {
  field: string;
  reason: string;
  message: string;
}

/** The answer of a call to /auth. `session.id` is the value of the cookie that the answer sets. */
export type AuthAnswer =
  | { status: 200 | 201; body: { status: SignInStatus }; session?: { id: string } }
  | { status: 202; body: { received: true } }
  | { status: 204; endSession?: boolean }
  | { status: 400 | 403 | 429 | 501; code: string; reason?: string; title: string; errors?: FieldError[]; retryAfter?: number };

/** What every call knows about the request. */
export interface AuthRequest {
  /** A short name of the browser and system, such as "Chrome, Mac". */
  device: string;
  /** The address of the person, from the load balancer. Null where there is none, as on a developer's machine. */
  ip: string | null;
  /** The value of the session cookie, if any. */
  sessionId: string | null;
}

export const accepted = (): AuthAnswer => ({ status: 202, body: { received: true } });

export function invalid(title: string, errors: FieldError[], reason?: string): AuthAnswer {
  return { status: 400, code: "VALIDATION", title, errors, ...(reason ? { reason } : {}) };
}

/** A short name of the browser and system, such as "Chrome, Mac", for the list of signed-in devices. */
export function deviceOf(userAgent: string | null): string {
  const agent = userAgent ?? "";
  const browser = /Edg\//.test(agent) ? "Edge" : /Firefox\//.test(agent) ? "Firefox" : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "Browser";
  const system = /iPhone|iPad/.test(agent) ? "iPhone" : /Android/.test(agent) ? "Android" : /Mac OS X/.test(agent) ? "Mac" : /Windows/.test(agent) ? "Windows" : /Linux/.test(agent) ? "Linux" : null;
  return system ? `${browser}, ${system}` : browser;
}
