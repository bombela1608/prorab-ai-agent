import { NextResponse } from "next/server";
import { mockEnabled } from "@/mocks/api";
import { MOCK_SESSION_COOKIE } from "@/mocks/auth";
import { deviceOf, type AuthAnswer, type AuthRequest } from "@/modules/identity/answers";
import { SESSION_COOKIE } from "@/modules/identity/rules";
import { SESSION_MAX_AGE_SECONDS, sessionOfToken } from "@/modules/identity/sessions";
import { PROBLEM_TYPE, withRequestId } from "@/platform/request";
import { t } from "@/ui/messages";
import { clientIp, cookieValue, sameOrigin } from "./request";

export { clientIp, sameOrigin };

// Route handlers of the REST sign-in API under /auth, as in docs/api/openapi.yaml.
// With MOCK_API=1 they answer from src/mocks/auth.ts; otherwise from src/modules/identity (MVP-B3).

export { PROBLEM_TYPE };
const CONTENT_TYPE_HEADER = "content-type";
const RETRY_AFTER_HEADER = "retry-after";
const USER_AGENT_HEADER = "user-agent";
/** Titles of the problems that the routes find themselves, before the handler runs. */
const OTHER_SITE_TITLE = "This request comes from another site.";
const NOT_AN_OBJECT_TITLE = "The body must be a JSON object.";
/** The reason of the refusal of a change from a demo session (PILOT-B11), as in docs/api/README.md#reasons. */
const DEMO_REASON = "demo";

type Handler = (body: Record<string, unknown>, request: AuthRequest) => AuthAnswer | Promise<AuthAnswer>;

function problem(answer: Extract<AuthAnswer, { code: string }>): NextResponse {
  const { status, code, reason, title, errors, retryAfter } = answer;
  return new NextResponse(JSON.stringify({ type: "about:blank", title, status, code, ...(reason ? { reason } : {}), ...(errors ? { errors } : {}) }), {
    status,
    headers: { [CONTENT_TYPE_HEADER]: PROBLEM_TYPE, ...(retryAfter ? { [RETRY_AFTER_HEADER]: String(retryAfter) } : {}) },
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
export function setSessionCookie(response: NextResponse, token: string, maxAgeSeconds: number = SESSION_MAX_AGE_SECONDS): void {
  response.cookies.set(SESSION_COOKIE, token, { ...SESSION_COOKIE_OPTIONS, maxAge: maxAgeSeconds });
}

/** Removes the cookie of a session. Without Secure and Path=/ the browser would keep a __Host- cookie. */
export function clearSessionCookie(response: NextResponse): void {
  response.cookies.delete({ name: SESSION_COOKIE, ...SESSION_COOKIE_OPTIONS });
}

function respond(answer: AuthAnswer, cookie: string): NextResponse {
  if ("code" in answer) return problem(answer);
  const response = answer.status === 204 ? new NextResponse(null, { status: 204 }) : NextResponse.json(answer.body, { status: answer.status });
  if ("session" in answer && answer.session) {
    if (cookie === SESSION_COOKIE) setSessionCookie(response, answer.session.id, "maxAgeSeconds" in answer.session ? answer.session.maxAgeSeconds : undefined);
    else response.cookies.set(cookie, answer.session.id, { httpOnly: true, sameSite: "lax", path: "/" });
  }
  if ("endSession" in answer && answer.endSession) {
    if (cookie === SESSION_COOKIE) clearSessionCookie(response);
    else response.cookies.delete(cookie);
  }
  return response;
}

/**
 * A POST handler of /auth: the mock with MOCK_API=1, the server otherwise. A demo session gets 403 READ_ONLY with `demo`
 * before the handler runs, unless `demo` allows it, as /auth/demo does to switch the role. Cost of that check: none
 * without a session cookie, otherwise one short system transaction.
 */
export function authRoute(mock: Handler, server: Handler, options: { body?: boolean; demo?: boolean } = {}) {
  return withRequestId(async (request: Request): Promise<Response> => {
    const useMock = mockEnabled();
    if (!useMock && !sameOrigin(request)) return problem({ status: 403, code: "FORBIDDEN", title: OTHER_SITE_TITLE });
    if (!useMock && !options.demo && (await sessionOfToken(cookieValue(request, SESSION_COOKIE)))?.demo) {
      return problem({ status: 403, code: "READ_ONLY", reason: DEMO_REASON, title: t("errors.demo") });
    }
    const body = options.body === false ? {} : await bodyOf(request);
    if (!body) return problem({ status: 400, code: "VALIDATION", title: NOT_AN_OBJECT_TITLE });
    const cookie = useMock ? MOCK_SESSION_COOKIE : SESSION_COOKIE;
    const context: AuthRequest = { device: deviceOf(request.headers.get(USER_AGENT_HEADER)), ip: clientIp(request), sessionId: cookieValue(request, cookie) };
    return respond(await (useMock ? mock : server)(body, context), cookie);
  });
}
