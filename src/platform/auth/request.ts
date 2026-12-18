import { config } from "@/platform/config";

// What the sign-in code reads from a request. Kept apart from routes.ts, which loads the mock.

/**
 * The address of the person, or null. Each trusted proxy appends the address it received the request from to
 * X-Forwarded-For, so the entry of the outermost one is TRUSTED_PROXIES from the end. Earlier entries come from the
 * browser. Without a trusted proxy there is no address that the browser cannot set.
 */
export function clientIp(request: Request, trustedProxies: number = config().TRUSTED_PROXIES): string | null {
  if (trustedProxies < 1) return null;
  const entries = (request.headers.get("x-forwarded-for") ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  // Fewer entries than proxies: the request came in through an inner proxy, which added the real address first.
  return entries[Math.max(0, entries.length - trustedProxies)] ?? null;
}

/** True if a POST comes from our own pages, or from a client that sends no Origin. Another Origin is refused. */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(config().APP_URL).origin;
}


/** The value of a cookie in a request, or null. */
export function cookieValue(request: Request, name: string): string | null {
  const value = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([key]) => key === name)?.[1];
  return value ? decodeURIComponent(value) : null;
}
