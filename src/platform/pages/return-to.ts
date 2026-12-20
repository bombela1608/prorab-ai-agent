import { ACCOUNT_PATHS } from "@/app/account/addresses";

// Where sign-in leads back to. Only our own pages are allowed, so a link cannot send a person to another site.

/** Header that the proxy sets on every page request of a company: the path and query of the page. */
export const RETURN_TO_HEADER = "x-return-to";

/** Returns the address if it is a page of this application, otherwise null. */
export function safeReturnTo(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  if (/[\u0000-\u001f]/.test(value)) return null;
  try {
    const base = "https://app.invalid";
    const url = new URL(value, base);
    if (url.origin !== base) return null;
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/_next/")) return null;
    // Dot segments can turn "/.//evil.example" into "//evil.example", which a browser reads as another host.
    const path = `${url.pathname}${url.search}${url.hash}`;
    if (path.startsWith("//")) return null;
    return path;
  } catch {
    return null;
  }
}

/** The sign-in page. With the mock it also leads to the role choice of /mock/sign-in. */
export const SIGN_IN_PATH = ACCOUNT_PATHS.signIn;

/** The sign-in page with the address to come back to. Pages of sign-in themselves are not returned to. */
export function signInHref(returnTo: string | null | undefined): string {
  const back = safeReturnTo(returnTo);
  return back && !isSignInFlow(back) ? `${SIGN_IN_PATH}?next=${encodeURIComponent(back)}` : SIGN_IN_PATH;
}

/** Pages a signed-out person uses, which make no sense to come back to after sign-in. */
const SIGN_IN_FLOW = [ACCOUNT_PATHS.signIn, ACCOUNT_PATHS.signUp, ACCOUNT_PATHS.checkEmail, `${ACCOUNT_PATHS.verify}/`, ACCOUNT_PATHS.forgot, `${ACCOUNT_PATHS.reset}/`];

function isSignInFlow(path: string): boolean {
  return SIGN_IN_FLOW.some((start) => path.startsWith(start));
}
