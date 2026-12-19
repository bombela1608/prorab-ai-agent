import { NextResponse, type NextRequest } from "next/server";
import { fileStoreOrigin } from "@/platform/config";
import { RETURN_TO_HEADER } from "@/platform/pages/return-to";
import { contentSecurityPolicy, CSP_HEADER } from "@/platform/pages/security-headers";

/** The pages of a company: they upload to the file store and show its pictures. */
const COMPANY_PATH = /^\/t\//;

let companyPolicy: string | undefined;

/**
 * The Content-Security-Policy of the pages of a company. It names the file store of the settings that the server runs
 * with, not of the build, so one image works with the bucket of each place (#59). Made once per process.
 */
function companyPagePolicy(): string {
  companyPolicy ??= contentSecurityPolicy({ fileStoreOrigin: fileStoreOrigin(), development: process.env.NODE_ENV === "development" });
  return companyPolicy;
}

/**
 * Tells the pages of a company and of the account their own address, so that an ended session can lead back to it after sign-in.
 * It checks nothing: every page checks the session itself. The pages of a company also get their Content-Security-Policy here.
 * Cost: no query and no call; the policy is made once.
 */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set(RETURN_TO_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  const response = NextResponse.next({ request: { headers } });
  if (COMPANY_PATH.test(request.nextUrl.pathname)) response.headers.set(CSP_HEADER, companyPagePolicy());
  return response;
}

export const config = {
  matcher: ["/t/:path*", "/account/:path*"],
};
