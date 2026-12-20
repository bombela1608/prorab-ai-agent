import { clientIp } from "@/platform/auth/request";
import { countAttempt, ipSubject } from "@/platform/rate-limit";
import { asSystem } from "@/platform/tenancy";
import { MINUTE_MS } from "@/platform/time/units";

/** Public operations of the portal: 60 per IP in a minute. See "Values" in docs/milestones/README.md. */
export const PORTAL_PUBLIC_PER_MINUTE = 60;

/**
 * Counts a public operation of the portal for the address of the request, and says whether it is within the limit.
 * A wrong token costs the same as a right one, so guessing links stays slow. Cost: one upsert of rate_limit.
 */
export async function portalLimit(request: Request, now: Date = new Date()): Promise<boolean> {
  const count = await asSystem((tx) => countAttempt(tx, `portal:ip:${ipSubject(clientIp(request))}`, MINUTE_MS, now));
  return count <= PORTAL_PUBLIC_PER_MINUTE;
}
