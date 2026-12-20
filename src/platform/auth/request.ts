import { config } from "@/platform/config";

// What the sign-in code reads from a request. Kept apart from routes.ts, which loads the mock.

/** Each proxy appends the address it received the request from. */
export const FORWARDED_FOR_HEADER = "x-forwarded-for";
/** The site of the page that sent a POST, set by the browser. */
export const ORIGIN_HEADER = "origin";
export const COOKIE_HEADER = "cookie";

/**
 * The address of the person, or null. Each trusted proxy appends the address it received the request from to
 * X-Forwarded-For, so the entry of the outermost one is TRUSTED_PROXIES from the end. Earlier entries come from the
 * browser. Without a trusted proxy there is no address that the browser cannot set.
 */
export function clientIp(request: Request, trustedProxies: number = config().TRUSTED_PROXIES): string | null {
  if (trustedProxies < 1) return null;
  const entries = (request.headers.get(FORWARDED_FOR_HEADER) ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  // Fewer entries than proxies: the request came in through an inner proxy, which added the real address first.
  return entries[Math.max(0, entries.length - trustedProxies)] ?? null;
}

/** True if a POST comes from our own pages, or from a client that sends no Origin. Another Origin is refused. */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get(ORIGIN_HEADER);
  return !origin || origin === new URL(config().APP_URL).origin;
}

/**
 * The value of a cookie in a request, or null. The value is all after the first `=`, as base64 may hold more. A value
 * that cannot be decoded counts as missing: the request is then not signed in, rather than failed.
 */
export function cookieValue(request: Request, name: string): string | null {
  for (const part of (request.headers.get(COOKIE_HEADER) ?? "").split(";")) {
    const pair = part.trim();
    const split = pair.indexOf("=");
    if (split < 0 || pair.slice(0, split) !== name) continue;
    const value = pair.slice(split + 1);
    if (!value) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return null;
    }
  }
  return null;
}
