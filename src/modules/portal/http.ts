import { NextResponse } from "next/server";
import { deviceOf } from "@/modules/identity/answers";
import { clientIp, cookieValue, ORIGIN_HEADER } from "@/platform/auth/request";
import { companySlugOfHost, platformUrl, requestHost } from "@/platform/hosts";
import { newId } from "@/platform/ids";
import { currentRequestId, PROBLEM_TYPE, withRequestId } from "@/platform/request";
import { BROWSER_COOKIE_MINUTES, PORTAL_BROWSER_COOKIE, PORTAL_SESSION_COOKIE } from "./rules";
import { endPortalSession, PORTAL_SESSION_MAX_AGE_SECONDS } from "./sessions";
import type { PortalAnswer, SignInRequest } from "./sign-in";

// The REST paths of the sign-in of customers on the host of a company: `{slug}.<platform>/auth/...` (PILOT-B7). On any
// other host they answer 404 and leave the staff paths of the same name to their own route.

const SECONDS_PER_MINUTE = 60;
/** Attributes of the portal cookies: the prefix __Host- needs Secure, Path=/ and no Domain, also to remove them. */
const COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;

/** The company address of the host of a request, or null on the application, the widget and the demo hosts. */
export const portalSlugOf = (request: Request) => companySlugOfHost(requestHost(request));

/** True if a POST comes from a page of this host, or from a client that sends no Origin. */
function sameHost(request: Request): boolean {
  const origin = request.headers.get(ORIGIN_HEADER);
  return !origin || origin === `${platformUrl().protocol}//${requestHost(request)}`;
}

function problem(answer: Extract<PortalAnswer, { code: string }>): NextResponse {
  const { status, code, reason, title, field, retryAfter } = answer;
  return new NextResponse(JSON.stringify({ type: "about:blank", title, status, code, ...(reason ? { reason } : {}), ...(field ? { errors: [{ field, code }] } : {}) }), {
    status,
    headers: { "content-type": PROBLEM_TYPE, ...(retryAfter ? { "retry-after": String(retryAfter) } : {}) },
  });
}

function respond(answer: PortalAnswer): NextResponse {
  if ("code" in answer) return problem(answer);
  const response = answer.status === 204 ? new NextResponse(null, { status: 204 }) : NextResponse.json(answer.body, { status: answer.status });
  if (answer.browser) response.cookies.set(PORTAL_BROWSER_COOKIE, answer.browser, { ...COOKIE_OPTIONS, maxAge: BROWSER_COOKIE_MINUTES * SECONDS_PER_MINUTE });
  if (answer.session) {
    response.cookies.set(PORTAL_SESSION_COOKIE, answer.session, { ...COOKIE_OPTIONS, maxAge: PORTAL_SESSION_MAX_AGE_SECONDS });
    // The mark of the browser has done its work once the customer is signed in.
    response.cookies.delete({ name: PORTAL_BROWSER_COOKIE, ...COOKIE_OPTIONS });
  }
  if (answer.endSession) response.cookies.delete({ name: PORTAL_SESSION_COOKIE, ...COOKIE_OPTIONS });
  return response;
}

async function bodyOf(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A POST handler of a sign-in path of the portal. Null when the host is no company: the caller then answers otherwise. */
export function portalAuthRoute(handler: (body: Record<string, unknown>, request: SignInRequest & { requestId: string }) => Promise<PortalAnswer>) {
  return withRequestId(async (request: Request): Promise<Response> => {
    const slug = portalSlugOf(request);
    if (!slug) return new NextResponse(null, { status: 404 });
    if (!sameHost(request)) return problem({ status: 403, code: "FORBIDDEN", title: "This request comes from another site." });
    const body = await bodyOf(request);
    if (!body) return problem({ status: 400, code: "VALIDATION", title: "The body must be a JSON object." });
    const context = {
      slug,
      ip: clientIp(request),
      browser: cookieValue(request, PORTAL_BROWSER_COOKIE),
      device: deviceOf(request.headers.get("user-agent")),
      requestId: currentRequestId() ?? newId(),
    };
    return respond(await handler(body, context));
  });
}

/** `POST /auth/sign-out` on the host of a company: ends the customer's session there and removes its cookie. */
export async function portalSignOut(request: Request): Promise<Response> {
  if (!sameHost(request)) return problem({ status: 403, code: "FORBIDDEN", title: "This request comes from another site." });
  const token = cookieValue(request, PORTAL_SESSION_COOKIE);
  if (token) await endPortalSession(token);
  return respond({ status: 204, endSession: true });
}
