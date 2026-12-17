import { NextResponse } from "next/server";
import { cookieOf, mockEnabled } from "@/mocks/api";
import { MOCK_SESSION_COOKIE, mockSignOut } from "@/mocks/auth";
import { SIGN_IN_PATH } from "@/platform/pages/return-to";

/**
 * Ends the session: 204 for the API, or back to sign-in for the form of the person's menu.
 * MVP-B3 ends the session in the database; until then only the mock has one.
 */
export async function POST(request: Request) {
  if (mockEnabled()) mockSignOut(cookieOf(request, MOCK_SESSION_COOKIE));
  const fromPage = (request.headers.get("accept") ?? "").includes("text/html");
  const response = fromPage ? NextResponse.redirect(new URL(SIGN_IN_PATH, request.url), 303) : new NextResponse(null, { status: 204 });
  response.cookies.delete(MOCK_SESSION_COOKIE);
  return response;
}
