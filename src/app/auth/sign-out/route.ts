import { NextResponse } from "next/server";
import { mockEnabled } from "@/mocks/api";
import { cookieValue } from "@/platform/auth/request";
import { MOCK_SESSION_COOKIE, mockSignOut } from "@/mocks/auth";
import { mockPortalSignOut } from "@/mocks/portal-auth";
import { MOCK_PORTAL_SESSION_COOKIE } from "@/mocks/portal-customer";
import { companySlugOfHost, requestHost } from "@/platform/hosts";
import { SESSION_COOKIE } from "@/modules/identity/rules";
import { endSessionOfToken } from "@/modules/identity/sessions";
import { clearSessionCookie, sameOrigin } from "@/platform/auth/routes";
import { SIGN_IN_PATH } from "@/platform/pages/return-to";
import { PORTAL_SIGN_IN_PATH } from "@/app/portal/paths";

/** After a form, the browser follows with a GET. */
const SEE_OTHER = 303;

/** Ends the session: 204 for the API, or back to sign-in for the form of the person's menu. */
export async function POST(request: Request) {
  // On the host of a company it ends the customer's session there (PILOT-B7); the server's part comes with #662.
  const portal = companySlugOfHost(requestHost(request)) !== null;
  if (mockEnabled() && portal) {
    mockPortalSignOut(request);
  } else if (mockEnabled()) {
    mockSignOut(cookieValue(request, MOCK_SESSION_COOKIE));
  } else {
    if (!sameOrigin(request)) return NextResponse.json({ type: "about:blank", title: "This request comes from another site.", status: 403, code: "FORBIDDEN" }, { status: 403 });
    const token = cookieValue(request, SESSION_COOKIE);
    if (token) await endSessionOfToken(token);
  }
  const fromPage = (request.headers.get("accept") ?? "").includes("text/html");
  // A relative Location: the browser stays on the host it is on. request.url is the address the server listens on behind
  // the load balancer (https://localhost:3000 on prod), and form-action 'self' blocked the redirect there (#249).
  const response = fromPage ? new NextResponse(null, { status: SEE_OTHER, headers: { location: portal ? PORTAL_SIGN_IN_PATH : SIGN_IN_PATH } }) : new NextResponse(null, { status: 204 });
  response.cookies.delete(MOCK_SESSION_COOKIE);
  if (portal) response.cookies.delete(MOCK_PORTAL_SESSION_COOKIE);
  clearSessionCookie(response);
  return response;
}
