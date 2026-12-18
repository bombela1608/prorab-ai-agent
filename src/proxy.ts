import { NextResponse, type NextRequest } from "next/server";
import { config as settings } from "@/platform/config";
import { fileLinkOrigin } from "@/platform/files";
import { contentSecurityPolicy, CSP_HEADER, newNonce } from "@/platform/pages/csp";
import { RETURN_TO_HEADER } from "@/platform/pages/return-to";

/** Paths whose pages lead back to themselves after sign-in. */
const RETURNING_PATHS = ["/t/", "/account/"];

/**
 * Gives every page its content security policy with a new nonce (MVP-I5); Next.js reads it from the request and puts
 * the nonce on the scripts of the page. Tells the pages of a company and of the account their own address, so that an
 * ended session can lead back to it after sign-in. It checks nothing: every page checks the session itself.
 */
export function proxy(request: NextRequest) {
  const policy = contentSecurityPolicy({
    nonce: newNonce(),
    development: process.env.NODE_ENV === "development",
    filesOrigin: fileLinkOrigin(),
    https: settings().APP_URL.startsWith("https:"),
  });
  const headers = new Headers(request.headers);
  headers.set(CSP_HEADER, policy);
  const { pathname, search } = request.nextUrl;
  if (RETURNING_PATHS.some((path) => pathname.startsWith(path))) headers.set(RETURN_TO_HEADER, `${pathname}${search}`);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(CSP_HEADER, policy);
  return response;
}

export const config = {
  // Every page, but not the files of the build, which carry no policy, nor the health check of the load balancer.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|health).*)"],
};
