import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";

// Attempts per key in fixed time windows, in the table rate_limit. See docs/data-model/15-shared-infrastructure.md#rate_limit.
// Keys name the action and the subject, such as `sign-in:email:anna@example.com`. The worker deletes old windows.

/**
 * The subject of a limit per IP for a request without an address. All such requests share it, so a missing address
 * never skips a limit.
 */
export const UNKNOWN_IP = "unknown";

/** The address of a request as the subject of a limit per IP. */
export const ipSubject = (ip: string | null): string => ip ?? UNKNOWN_IP;

/**
 * How long a window stays after it starts. The longest window in use is one hour; a day leaves room for questions from
 * support. A longer window would be deleted while it still counts, so countAttempt refuses one.
 */
export const RATE_LIMIT_KEPT_MS = 24 * 60 * 60_000;

/** Start of the window of an instant: windows begin at multiples of their length since 1970. */
export function windowStart(now: Date, windowMs: number): Date {
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs);
}

/** Seconds until the window of an instant ends, for Retry-After. At least one. */
export function secondsLeft(now: Date, windowMs: number): number {
  return Math.max(1, Math.ceil((windowStart(now, windowMs).getTime() + windowMs - now.getTime()) / 1000));
}

/**
 * Counts one attempt, or `amount` of them, and returns the attempts of the window, these included. One statement, safe
 * at the same time.
 * Times come from `now`, the clock of the command, as in forgetAttempt, not from the database (#142).
 */
export async function countAttempt(tx: Transaction, key: string, windowMs: number, now: Date, amount = 1): Promise<number> {
  if (windowMs > RATE_LIMIT_KEPT_MS) throw new Error(`A window of ${windowMs} ms outlives the cleaning of rate_limit.`);
  const start = windowStart(now, windowMs);
  const [row] = await tx.$queryRaw<{ attempts: number }[]>`
    insert into rate_limit (id, key, window_start, attempts, created_at, updated_at) values (${newId()}::uuid, ${key}, ${start}, ${amount}, ${now}, ${now})
    on conflict (key, window_start) do update set attempts = rate_limit.attempts + ${amount}, updated_at = ${now}, version = rate_limit.version + 1
    returning attempts`;
  return row.attempts;
}

/**
 * Takes back one attempt that countAttempt counted, as after a correct sign-in, which counts first so that requests at
 * the same time cannot pass the limit together. Never goes below zero.
 */
export async function forgetAttempt(tx: Transaction, key: string, windowMs: number, now: Date): Promise<void> {
  await tx.rateLimit.updateMany({
    where: { key, windowStart: windowStart(now, windowMs), attempts: { gt: 0 } },
    data: { attempts: { decrement: 1 }, updatedAt: now, version: { increment: 1 } },
  });
}

/** Sets the attempts of the current window to zero, as after a correct sign-in. */
export async function resetAttempts(tx: Transaction, key: string, windowMs: number, now: Date): Promise<void> {
  await tx.rateLimit.deleteMany({ where: { key, windowStart: windowStart(now, windowMs) } });
}
