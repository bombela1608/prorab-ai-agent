import { config } from "@/platform/config";
import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import { countAttempt, secondsLeft } from "@/platform/rate-limit";
import { asSystem } from "@/platform/tenancy";
import { LAST_SEEN_STEP_MINUTES, SESSION_IDLE_HOURS, SESSION_MAX_DAYS } from "./rules";
import { hashToken, newToken } from "./secrets";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "@/platform/time/units";

// Sessions of staff logins in user_session. The cookie holds a random token; the table holds only its hash.

/** How long the cookie lives in the browser: as long as the session can. */
export const SESSION_MAX_AGE_SECONDS = (SESSION_MAX_DAYS * DAY_MS) / 1000;

/**
 * Requests that one demo session may send in a minute (PILOT-B11). Enough for a person who clicks fast through pages;
 * a script that copies the demo company stops here.
 */
export const DEMO_REQUESTS_PER_MINUTE = 120;

/**
 * Starts a session of a login. Returns the token for the cookie. `lastsMs` makes it shorter than SESSION_MAX_DAYS, as
 * a demo session.
 */
export async function startSession(tx: Transaction, userId: string, device: string, ip: string | null, now: Date, lastsMs: number = SESSION_MAX_DAYS * DAY_MS): Promise<string> {
  const token = newToken();
  await tx.userSession.create({
    data: {
      id: newId(),
      tokenHash: hashToken(token),
      subjectType: "app_user",
      subjectId: userId,
      deviceName: device,
      ip,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + lastsMs),
    },
  });
  return token;
}

/** A session that is in use: not ended, not expired, used within SESSION_IDLE_HOURS. */
function inUse(now: Date) {
  return { endedAt: null, expiresAt: { gt: now }, lastSeenAt: { gt: new Date(now.getTime() - SESSION_IDLE_HOURS * HOUR_MS) } };
}

export interface CurrentSession {
  id: string;
  userId: string;
  /**
   * Set for a session of a demo login (PILOT-B11): it reads only the demo company and changes nothing. `retryAfter` is
   * the seconds to wait once the session sent more than DEMO_REQUESTS_PER_MINUTE, otherwise null.
   */
  demo?: { retryAfter: number | null };
}

/**
 * The session of a cookie, or null. Saves the time of last use at most every LAST_SEEN_STEP_MINUTES.
 * Cost: one transaction with two queries, and an update at most every few minutes.
 */
export async function sessionOfToken(token: string | null | undefined, now: Date = new Date()): Promise<CurrentSession | null> {
  if (!token) return null;
  return asSystem((tx) => sessionIn(tx, token, now));
}

/**
 * The session of a cookie inside a system transaction that the caller opened, so other system reads of the request can
 * share it (staffOfToken). The same checks as sessionOfToken: in use, of a login that is not disabled. A demo session
 * ends here while DEMO_ENABLED is false, and counts each request against DEMO_REQUESTS_PER_MINUTE: one more statement,
 * only for a demo session.
 */
export async function sessionIn(tx: Transaction, token: string, now: Date): Promise<CurrentSession | null> {
  const session = await tx.userSession.findFirst({
    where: { tokenHash: hashToken(token), subjectType: "app_user", ...inUse(now) },
    select: { id: true, subjectId: true, lastSeenAt: true },
  });
  if (!session) return null;
  const user = await tx.appUser.findUnique({ where: { id: session.subjectId }, select: { disabledAt: true, isDemo: true } });
  if (!user || user.disabledAt) return null;
  if (user.isDemo && !config().DEMO_ENABLED) {
    await tx.userSession.update({ where: { id: session.id }, data: { endedAt: now, updatedAt: now } });
    return null;
  }
  if (now.getTime() - session.lastSeenAt.getTime() >= LAST_SEEN_STEP_MINUTES * MINUTE_MS) {
    await tx.userSession.update({ where: { id: session.id }, data: { lastSeenAt: now, updatedAt: now } });
  }
  if (!user.isDemo) return { id: session.id, userId: session.subjectId };
  const sent = await countAttempt(tx, `demo-requests:${session.id}`, MINUTE_MS, now);
  return { id: session.id, userId: session.subjectId, demo: { retryAfter: sent > DEMO_REQUESTS_PER_MINUTE ? secondsLeft(now, MINUTE_MS) : null } };
}

/** The sessions of a login that are in use, the newest first. */
export function sessionsOf(tx: Transaction, userId: string, now: Date) {
  return tx.userSession.findMany({ where: { subjectType: "app_user", subjectId: userId, ...inUse(now) }, orderBy: { lastSeenAt: "desc" } });
}

/** Ends sessions of a login: one, all but one, or all. */
export async function endSessions(tx: Transaction, userId: string, now: Date, which: { only?: string; except?: string } = {}): Promise<void> {
  await tx.userSession.updateMany({
    where: { subjectType: "app_user", subjectId: userId, endedAt: null, ...(which.only ? { id: which.only } : {}), ...(which.except ? { id: { not: which.except } } : {}) },
    data: { endedAt: now, updatedAt: now },
  });
}

/** Ends the session of a cookie, as sign-out does. */
export async function endSessionOfToken(token: string, now: Date = new Date()): Promise<void> {
  await asSystem((tx) => tx.userSession.updateMany({ where: { tokenHash: hashToken(token), endedAt: null }, data: { endedAt: now, updatedAt: now } }));
}
