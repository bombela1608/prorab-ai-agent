import { NextResponse } from "next/server";
import { mockEnabled } from "@/mocks/api";
import { MOCK_SESSION_COOKIE } from "@/mocks/auth";
import { deviceOf, type AuthAnswer, type AuthRequest } from "@/modules/identity/answers";
import { SESSION_COOKIE } from "@/modules/identity/rules";
import { SESSION_MAX_AGE_SECONDS } from "@/modules/identity/sessions";
import { withRequestId } from "@/platform/request";
import { clientIp, cookieValue, sameOrigin } from "./request";

export { clientIp, sameOrigin };

// Route handlers of the REST sign-in API under /auth, as in docs/api/openapi.yaml.
// With MOCK_API=1 they answer from src/mocks/auth.ts; otherwise from src/modules/identity (MVP-B3).

/** Media type of an error answer. See "REST conventions" in docs/api/README.md. */
export const PROBLEM_TYPE = "application/problem+json";

type Handler = (body: Record<string, unknown>, request: AuthRequest) => AuthAnswer | Promise<AuthAnswer>;

function problem(answer: Extract<AuthAnswer, { code: string }>): NextResponse {
  const { status, code, reason, title, errors, retryAfter } = answer;
  return new NextResponse(JSON.stringify({ type: "about:blank", title, status, code, ...(reason ? { reason } : {}), ...(errors ? { errors } : {}) }), {
    status,
    headers: { "content-type": PROBLEM_TYPE, ...(retryAfter ? { "retry-after": String(retryAfter) } : {}) },
  });
}

async function bodyOf(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Attributes of the session cookie. Its prefix __Host- needs Secure, Path=/ and no Domain, also to remove it. */
const SESSION_COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;

/** Sets the cookie of a session: HttpOnly, Secure, SameSite=Lax and for this hostname only. */
export function setSessionCookie(response: NextResponse, token: string): void {
  response.cookies.set(SESSION_COOKIE, token, { ...SESSION_COOKIE_OPTIONS, maxAge: SESSION_MAX_AGE_SECONDS });
}

/** Removes the cookie of a session. Without Secure and Path=/ the browser would keep a __Host- cookie. */
export function clearSessionCookie(response: NextResponse): void {
  response.cookies.delete({ name: SESSION_COOKIE, ...SESSION_COOKIE_OPTIONS });
}

function respond(answer: AuthAnswer, cookie: string): NextResponse {
  if ("code" in answer) return problem(answer);
  const response = answer.status === 204 ? new NextResponse(null, { status: 204 }) : NextResponse.json(answer.body, { status: answer.status });
  if ("session" in answer && answer.session) {
    if (cookie === SESSION_COOKIE) setSessionCookie(response, answer.session.id);
    else response.cookies.set(cookie, answer.session.id, { httpOnly: true, sameSite: "lax", path: "/" });
  }
  if ("endSession" in answer && answer.endSession) {
    if (cookie === SESSION_COOKIE) clearSessionCookie(response);
    else response.cookies.delete(cookie);
  }
  return response;
}

/** A POST handler of /auth: the mock with MOCK_API=1, the server otherwise. */
export function authRoute(mock: Handler, server: Handler, options: { body?: boolean } = {}) {
  return withRequestId(async (request: Request): Promise<Response> => {
    const useMock = mockEnabled();
    if (!useMock && !sameOrigin(request)) return problem({ status: 403, code: "FORBIDDEN", title: "This request comes from another site." });
    const body = options.body === false ? {} : await bodyOf(request);
    if (!body) return problem({ status: 400, code: "VALIDATION", title: "The body must be a JSON object." });
    const cookie = useMock ? MOCK_SESSION_COOKIE : SESSION_COOKIE;
    const context: AuthRequest = { device: deviceOf(request.headers.get("user-agent")), ip: clientIp(request), sessionId: cookieValue(request, cookie) };
    return respond(await (useMock ? mock : server)(body, context), cookie);
  });
}
