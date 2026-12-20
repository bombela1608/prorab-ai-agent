import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import { asSystem } from "@/platform/tenancy";
import { LAST_SEEN_STEP_MINUTES, SESSION_IDLE_HOURS, SESSION_MAX_DAYS } from "./rules";
import { hashToken, newToken } from "./secrets";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "@/platform/time/units";

// Sessions of staff logins in user_session. The cookie holds a random token; the table holds only its hash.

/** How long the cookie lives in the browser: as long as the session can. */
export const SESSION_MAX_AGE_SECONDS = (SESSION_MAX_DAYS * DAY_MS) / 1000;

/** Starts a session of a login. Returns the token for the cookie. */
export async function startSession(tx: Transaction, userId: string, device: string, ip: string | null, now: Date): Promise<string> {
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
      expiresAt: new Date(now.getTime() + SESSION_MAX_DAYS * DAY_MS),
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
 * share it (staffOfToken). The same checks as sessionOfToken: in use, of a login that is not disabled.
 */
export async function sessionIn(tx: Transaction, token: string, now: Date): Promise<CurrentSession | null> {
  const session = await tx.userSession.findFirst({
    where: { tokenHash: hashToken(token), subjectType: "app_user", ...inUse(now) },
    select: { id: true, subjectId: true, lastSeenAt: true },
  });
  if (!session) return null;
  const user = await tx.appUser.findUnique({ where: { id: session.subjectId }, select: { disabledAt: true } });
  if (!user || user.disabledAt) return null;
  if (now.getTime() - session.lastSeenAt.getTime() >= LAST_SEEN_STEP_MINUTES * MINUTE_MS) {
    await tx.userSession.update({ where: { id: session.id }, data: { lastSeenAt: now, updatedAt: now } });
  }
  return { id: session.id, userId: session.subjectId };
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
