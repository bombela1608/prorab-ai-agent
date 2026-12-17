import { NextResponse, type NextRequest } from "next/server";
import { RETURN_TO_HEADER } from "@/platform/pages/return-to";

/**
 * Tells the pages of a company and of the account their own address, so that an ended session can lead back to it after sign-in.
 * It checks nothing: every page checks the session itself.
 */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set(RETURN_TO_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/t/:path*", "/account/:path*"],
};
