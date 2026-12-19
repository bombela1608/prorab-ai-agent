import { NextResponse, type NextRequest } from "next/server";
import { fileStoreOrigin } from "@/platform/config";
import { hostServes, requestHost } from "@/platform/hosts";
import { RETURN_TO_HEADER } from "@/platform/pages/return-to";
import { contentSecurityPolicy, CSP_HEADER } from "@/platform/pages/security-headers";

/** The pages of a company: they upload to the file store and show its pictures. */
const COMPANY_PATH = /^\/t\//;
/** The pages that get their own address in RETURN_TO_HEADER: those of a company and of the account. */
const RETURN_PATH = /^\/(t|account)(\/|$)/;
const NOT_FOUND = 404;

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
 * Runs before every request. The widget host answers only the paths of the widget, and every other host none of them:
 * anything else is 404 (#179). The pages of a company and of the account learn their own address, so that an ended
 * session can lead back to it after sign-in; the pages of a company also get their Content-Security-Policy here. It
 * checks no session: every page checks it itself.
 * Cost: no query and no call; a few string comparisons, and the policy is made once.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (!hostServes(requestHost(request), pathname)) return new NextResponse(null, { status: NOT_FOUND });
  if (!RETURN_PATH.test(pathname)) return NextResponse.next();
  const headers = new Headers(request.headers);
  headers.set(RETURN_TO_HEADER, `${pathname}${search}`);
  const response = NextResponse.next({ request: { headers } });
  if (COMPANY_PATH.test(pathname)) response.headers.set(CSP_HEADER, companyPagePolicy());
  return response;
}
