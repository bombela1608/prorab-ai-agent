import { NextResponse } from "next/server";
import { cookieValue } from "@/platform/auth/request";
import { mockPortalCustomer } from "./api";
import { MOCK_PORTAL_SESSION_COOKIE, type MockAuthAnswer } from "./portal-customer";

// The REST sign-in paths of a customer on the host of a company in the mock: the same answers as
// src/modules/portal/http.ts of PILOT-B7 (#662), with the session in MOCK_PORTAL_SESSION_COOKIE.

/** The attributes of the mock's session cookie: like the server's, but without Secure, for http://alpha.localhost. */
const COOKIE_OPTIONS = { httpOnly: true, sameSite: "lax", path: "/" } as const;
/** How long the cookie lives, as the longest session of the server. */
const SESSION_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;

function respond(answer: MockAuthAnswer): NextResponse {
  const response =
    answer.body === undefined
      ? new NextResponse(null, { status: answer.status })
      : NextResponse.json(answer.body, { status: answer.status, headers: answer.status >= 400 ? { "content-type": "application/problem+json" } : undefined });
  if (answer.session) response.cookies.set(MOCK_PORTAL_SESSION_COOKIE, answer.session, { ...COOKIE_OPTIONS, maxAge: SESSION_MAX_AGE_SECONDS });
  if (answer.endSession) response.cookies.delete({ name: MOCK_PORTAL_SESSION_COOKIE, ...COOKIE_OPTIONS });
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

/** `POST /auth/magic-link` or `/auth/magic-link/confirm` of the mock. */
export async function mockPortalAuth(kind: "request" | "confirm", request: Request): Promise<Response> {
  const body = await bodyOf(request);
  if (!body) return respond({ status: 400, body: { type: "about:blank", title: "The body must be a JSON object.", status: 400, code: "VALIDATION" } });
  return respond(kind === "request" ? mockPortalCustomer.requestSignIn(request, body) : mockPortalCustomer.confirmSignIn(request, body));
}

/** `POST /auth/sign-out` of the mock on the host of a company. */
export function mockPortalSignOut(request: Request): NextResponse {
  return respond(mockPortalCustomer.signOut(request, cookieValue(request, MOCK_PORTAL_SESSION_COOKIE)));
}

/** The cookie value of a customer's session in the mock. */
export const mockPortalCookie = (request: Request) => cookieValue(request, MOCK_PORTAL_SESSION_COOKIE);
