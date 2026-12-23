import { NextResponse, type NextRequest } from "next/server";
import { fileStoreOrigin } from "@/platform/config";
import { companySlugOfHost, hostServes, requestHost } from "@/platform/hosts";
import { LINK_PAGE_PATH } from "@/platform/links/paths";
import { RETURN_TO_HEADER } from "@/platform/pages/return-to";
import { contentSecurityPolicy, CSP_HEADER } from "@/platform/pages/security-headers";

/** The pages that get their own address in RETURN_TO_HEADER: those of a company and of the account. */
const RETURN_PATH = /^\/(t|account)(\/|$)/;
/**
 * The paths without the policy of the pages: the chat page, which sends its own (src/modules/conversations/frame.ts),
 * and the built files of Next.js, which are no pages.
 */
const WITHOUT_PAGE_POLICY = /^\/(frame$|_next\/)/;
const NOT_FOUND = 404;
/** The GraphQL endpoint of the portal on a company host, and the route that answers it (PILOT-B4). */
const PORTAL_GRAPHQL = "/graphql";
/** The portal routes, also written with encoded characters, doubled slashes or capitals (review of #564). */
const PORTAL_ROUTE = /^\/+portal(\/|$)/i;
const PORTAL_GRAPHQL_ROUTE = "/portal/graphql";
/** Where the link pages of a company host are built: /q/<token> is answered by /portal/q/<token> (PILOT-F4.5). */
const PORTAL_PAGES = "/portal";

let storeOrigin: { value: string | undefined } | undefined;

/** The file store of the settings that the server runs with, not of the build, so one image works in each place (#59). */
function storeOfThisServer(): string | undefined {
  storeOrigin ??= { value: fileStoreOrigin() };
  return storeOrigin.value;
}

/** The path with its encoded characters decoded, or as it is when it cannot be decoded. */
function decodedPath(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

/** A new nonce: 128 random bits, as the Next.js guide to the Content-Security-Policy makes it. */
function newNonce(): string {
  return Buffer.from(crypto.randomUUID()).toString("base64");
}

/**
 * Runs before every request. The widget host answers only the paths of the widget, and every other host none of them:
 * anything else is 404 (#179). On the host of a company, /graphql is the portal endpoint (PILOT-B4); its route answers
 * no other address. Every page gets a Content-Security-Policy with a new nonce, on the request, where Next.js
 * reads it to mark its scripts, and on the answer (#50). The pages of a company and of the account learn their own
 * address, so that an ended session can lead back to it after sign-in. A link page of a company host, such as the quote
 * at /q/<token>, is answered by its page under /portal, with the policy of the pages (PILOT-F4.5); on any other host
 * it has no page. It checks no session: every page checks it itself.
 * Cost: no query and no call; a few string comparisons and one random UUID per page.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const host = requestHost(request);
  if (!hostServes(host, pathname)) return new NextResponse(null, { status: NOT_FOUND });
  // The portal routes are reached only through the host of a company, so the company always comes from the hostname.
  if (PORTAL_ROUTE.test(decodedPath(pathname))) return new NextResponse(null, { status: NOT_FOUND });
  if (pathname === PORTAL_GRAPHQL && companySlugOfHost(host)) return NextResponse.rewrite(new URL(PORTAL_GRAPHQL_ROUTE, request.url));
  const portalPage = LINK_PAGE_PATH.test(pathname) && companySlugOfHost(host) ? new URL(`${PORTAL_PAGES}${pathname}${search}`, request.url) : null;
  const returns = RETURN_PATH.test(pathname);
  const policy = WITHOUT_PAGE_POLICY.test(pathname)
    ? null
    : contentSecurityPolicy({ fileStoreOrigin: storeOfThisServer(), development: process.env.NODE_ENV === "development", nonce: newNonce() });
  if (!returns && !policy) return NextResponse.next();
  const headers = new Headers(request.headers);
  if (returns) headers.set(RETURN_TO_HEADER, `${pathname}${search}`);
  if (policy) headers.set(CSP_HEADER, policy);
  const response = portalPage ? NextResponse.rewrite(portalPage, { request: { headers } }) : NextResponse.next({ request: { headers } });
  if (policy) response.headers.set(CSP_HEADER, policy);
  return response;
}
