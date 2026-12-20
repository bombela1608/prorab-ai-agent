import { NextResponse, type NextRequest } from "next/server";
import { fileStoreOrigin } from "@/platform/config";
import { hostServes, requestHost } from "@/platform/hosts";
import { RETURN_TO_HEADER } from "@/platform/pages/return-to";
import { contentSecurityPolicy, CSP_HEADER, newNonce } from "@/platform/pages/security-headers";
import { FRAME_PATH } from "../widget/protocol";

/** The pages of a company: they upload to the file store and show its pictures. */
const COMPANY_PATH = /^\/t\//;
/** The pages that get their own address in RETURN_TO_HEADER: those of a company and of the account. */
const RETURN_PATH = /^\/(t|account)(\/|$)/;
/** Files of the build, which run no page and need no policy. */
const BUILD_FILES = /^\/_next\/static\//;
const NOT_FOUND = 404;

let storeOrigin: { value: string | undefined } | undefined;

/**
 * The file store of the settings that the server runs with, not of the build, so one image works with the bucket of
 * each place (#59). Read once per process.
 */
function companyFileStore(): string | undefined {
  storeOrigin ??= { value: fileStoreOrigin() };
  return storeOrigin.value;
}

/**
 * Runs before every request. The widget host answers only the paths of the widget, and every other host none of them:
 * anything else is 404 (#179). Every page but the chat page, which sends its own, gets a Content-Security-Policy with a
 * new nonce; Next.js reads it from the request and puts the nonce on the scripts of the page (C-13). The pages of a
 * company and of the account learn their own address, so that an ended session can lead back to it after sign-in. It
 * checks no session: every page checks it itself.
 * Cost: no query and no call; 16 random bytes and a few string operations. The file store is read once.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (!hostServes(requestHost(request), pathname)) return new NextResponse(null, { status: NOT_FOUND });
  if (pathname === FRAME_PATH || BUILD_FILES.test(pathname)) return NextResponse.next();
  const policy = contentSecurityPolicy({
    nonce: newNonce(),
    fileStoreOrigin: COMPANY_PATH.test(pathname) ? companyFileStore() : undefined,
    development: process.env.NODE_ENV === "development",
  });
  const headers = new Headers(request.headers);
  headers.set(CSP_HEADER, policy);
  if (RETURN_PATH.test(pathname)) headers.set(RETURN_TO_HEADER, `${pathname}${search}`);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(CSP_HEADER, policy);
  return response;
}
