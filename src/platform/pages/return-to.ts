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
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/** The sign-in page with the address to come back to. With the mock it is the role choice of /mock/sign-in. */
export function signInHref(returnTo: string | null | undefined, mock: boolean): string {
  const page = mock ? "/mock/sign-in" : "/account/sign-in";
  const back = safeReturnTo(returnTo);
  return back ? `${page}?next=${encodeURIComponent(back)}` : page;
}
