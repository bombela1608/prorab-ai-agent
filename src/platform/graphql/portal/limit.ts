import { clientIp } from "@/platform/auth/request";
import { countAttempt, ipSubject } from "@/platform/rate-limit";
import { asSystem } from "@/platform/tenancy";
import { MINUTE_MS } from "@/platform/time/units";

/** Public operations of the portal: 60 per IP in a minute. See "Values" in docs/milestones/README.md. */
export const PORTAL_PUBLIC_PER_MINUTE = 60;

/**
 * Counts the public operations of a portal request for its address, one for each root field, aliases too, and says
 * whether they are within the limit (review of #564). A wrong token costs the same as a right one, so guessing links
 * stays slow. Cost: one upsert of rate_limit.
 */
export async function portalLimit(request: Request, operations: number, now: Date = new Date()): Promise<boolean> {
  const count = await asSystem((tx) => countAttempt(tx, `portal:ip:${ipSubject(clientIp(request))}`, MINUTE_MS, now, operations));
  return count <= PORTAL_PUBLIC_PER_MINUTE;
}

/** Deepest selection of a portal request. The deepest public answer, a line price of a quote, is 4. */
export const PORTAL_MAX_DEPTH = 8;
/** Most fields in one portal request, with fragments counted where they are spread. A quote page asks for about 30. */
export const PORTAL_MAX_FIELDS = 150;
