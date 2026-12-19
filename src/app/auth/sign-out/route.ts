import { NextResponse } from "next/server";
import { mockEnabled } from "@/mocks/api";
import { cookieValue } from "@/platform/auth/request";
import { MOCK_SESSION_COOKIE, mockSignOut } from "@/mocks/auth";
import { SESSION_COOKIE } from "@/modules/identity/rules";
import { endSessionOfToken } from "@/modules/identity/sessions";
import { clearSessionCookie, sameOrigin } from "@/platform/auth/routes";
import { SIGN_IN_PATH } from "@/platform/pages/return-to";

/** Ends the session: 204 for the API, or back to sign-in for the form of the person's menu. */
export async function POST(request: Request) {
  if (mockEnabled()) {
    mockSignOut(cookieValue(request, MOCK_SESSION_COOKIE));
  } else {
    if (!sameOrigin(request)) return NextResponse.json({ type: "about:blank", title: "This request comes from another site.", status: 403, code: "FORBIDDEN" }, { status: 403 });
    const token = cookieValue(request, SESSION_COOKIE);
    if (token) await endSessionOfToken(token);
  }
  const fromPage = (request.headers.get("accept") ?? "").includes("text/html");
  const response = fromPage ? NextResponse.redirect(new URL(SIGN_IN_PATH, request.url), 303) : new NextResponse(null, { status: 204 });
  response.cookies.delete(MOCK_SESSION_COOKIE);
  clearSessionCookie(response);
  return response;
}
