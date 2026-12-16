import { NextResponse } from "next/server";
import { MOCK_ROLE_COOKIE, mockEnabled } from "@/mocks/api";
import { signInHref } from "@/platform/pages/return-to";

/**
 * Ends the session: 204 for the API, or back to sign-in for the form of the person's menu.
 * MVP-B3 also ends the session in the database; until then only the mock has one.
 */
export async function POST(request: Request) {
  const fromPage = (request.headers.get("accept") ?? "").includes("text/html");
  const response = fromPage ? NextResponse.redirect(new URL(signInHref(null, mockEnabled()), request.url), 303) : new NextResponse(null, { status: 204 });
  response.cookies.delete(MOCK_ROLE_COOKIE);
  return response;
}
