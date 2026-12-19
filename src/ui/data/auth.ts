import type { SignInStatus } from "@/modules/identity/rules";
import type { Outcome, UserErrorShape } from "./outcome";

// Calls of the REST sign-in API from the pages, read into the same outcomes as GraphQL changes, so Form shows them
// in one way. See the paths under /auth in docs/api/openapi.yaml.

const SECONDS_PER_MINUTE = 60;

/** What a successful call returns: the sign-in status, or null for 202 and 204. */
export type AuthValue = SignInStatus | null;

interface Problem {
  code?: string;
  reason?: string;
  title?: string;
  errors?: { field: string; reason?: string; message: string }[];
}

/**
 * Posts to a path of /auth. `fields` names the form field of each API field, such as `full_name` → `fullName`.
 * 429 becomes RATE_LIMITED with the minutes to wait from Retry-After.
 */
export async function postAuth(path: string, body: Record<string, unknown>, fields: Record<string, string> = {}): Promise<Outcome<AuthValue>> {
  let response: Response;
  try {
    response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
  } catch {
    return { kind: "offline" };
  }
  if (response.ok) {
    if (response.status !== 200 && response.status !== 201) return { kind: "ok", value: null };
    // A proxy or a captive portal can answer 200 with a page of its own: that is no answer of ours.
    const answer = (await response.json().catch(() => null)) as { status?: SignInStatus } | null;
    if (!answer || typeof answer !== "object") return { kind: "failed", code: "INTERNAL", message: "", requestId: null };
    return { kind: "ok", value: answer.status ?? null };
  }
  const problem = ((await response.json().catch(() => ({}))) ?? {}) as Problem;
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after") ?? 0);
    const minutes = Math.max(1, Math.ceil(seconds / SECONDS_PER_MINUTE));
    return { kind: "refused", errors: [{ code: "RATE_LIMITED", reason: "too_many_attempts", message: problem.title ?? "", field: null, details: { minutes } }], current: null };
  }
  if (response.status === 400) {
    const errors: UserErrorShape[] = (problem.errors ?? []).map((error) => ({
      code: "VALIDATION",
      reason: error.reason ?? null,
      message: error.message,
      field: [fields[error.field] ?? error.field],
    }));
    if (errors.length === 0) errors.push({ code: problem.code ?? "VALIDATION", reason: problem.reason ?? null, message: problem.title ?? "", field: null });
    return { kind: "refused", errors, current: null };
  }
  return { kind: "failed", code: problem.code ?? "INTERNAL", message: problem.title ?? "", requestId: response.headers.get("x-request-id") };
}
