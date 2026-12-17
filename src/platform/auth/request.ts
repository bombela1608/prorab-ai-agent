import { config } from "@/platform/config";

// What the sign-in code reads from a request. Kept apart from routes.ts, which loads the mock.

/**
 * The address of the person. The load balancer adds it as the last entry of X-Forwarded-For; earlier entries come
 * from the browser and are not trusted. Without a load balancer, as on a developer's machine, there is none.
 */
export function clientIp(request: Request): string | null {
  const entries = (request.headers.get("x-forwarded-for") ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  return entries.at(-1) ?? null;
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
