import { AUTH_PATHS } from "@/modules/identity/rules";
import { DEMO_AUTH_PATH, type DemoRole } from "./paths";

// Calls of /demo to the REST paths /auth/demo and /auth/sign-out, read into the states of the page.

/** The status of a session of a real login in the browser (PILOT-B11): it is never replaced without a question. */
const CONFLICT = 409;
/** The status while the demo is switched off. */
const NOT_FOUND = 404;
const TOO_MANY = 429;
const SECONDS_PER_MINUTE = 60;

export type DemoStartResult =
  | { kind: "opened"; url: string }
  | { kind: "signedIn" }
  | { kind: "off" }
  | { kind: "tooMany"; minutes: number }
  | { kind: "offline" }
  | { kind: "failed" };

/** Starts a demo session of the role. Returns the first page of the role, or why it did not start. */
export async function startDemo(role: DemoRole): Promise<DemoStartResult> {
  let response: Response;
  try {
    response = await fetch(DEMO_AUTH_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role }), credentials: "same-origin" });
  } catch {
    return { kind: "offline" };
  }
  if (response.ok) {
    const answer = (await response.json().catch(() => null)) as { url?: unknown } | null;
    // A proxy or a captive portal can answer 200 with a page of its own: that is no answer of ours.
    return typeof answer?.url === "string" ? { kind: "opened", url: answer.url } : { kind: "failed" };
  }
  if (response.status === NOT_FOUND) return { kind: "off" };
  if (response.status === TOO_MANY) {
    const seconds = Number(response.headers.get("retry-after") ?? 0);
    return { kind: "tooMany", minutes: Math.max(1, Math.ceil(seconds / SECONDS_PER_MINUTE)) };
  }
  if (response.status === CONFLICT) {
    const problem = (await response.json().catch(() => null)) as { reason?: unknown } | null;
    if (problem?.reason === "signed_in") return { kind: "signedIn" };
  }
  return { kind: "failed" };
}

/** Ends the session of the real login in this browser, then starts the demo of the role. */
export async function signOutAndStartDemo(role: DemoRole): Promise<DemoStartResult> {
  try {
    const response = await fetch(AUTH_PATHS.signOut, { method: "POST", credentials: "same-origin" });
    if (!response.ok) return { kind: "failed" };
  } catch {
    return { kind: "offline" };
  }
  return startDemo(role);
}
