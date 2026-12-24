import pg from "pg";
import { config } from "@/platform/config";
import type { Transaction } from "@/platform/db";
import { errorReporter } from "@/platform/error-reporter";
import type { EventBus } from "@/platform/events";
import { newId } from "@/platform/ids";
import { errorFields, log } from "@/platform/log";
import { DEMO_SLUG } from "@/platform/demo";
import { asSystem } from "@/platform/tenancy";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { buildDemoCompany, DEMO_COMPANY } from "./build";

// The copies of the demo company (PILOT-B11.4): a new copy is built under its own address, and one transaction gives it
// the address `demo` when it is complete. The old copy gets an address of an old copy, which the purge deletes.

export { DEMO_SLUG } from "@/platform/demo";

/** A copy that is being built has this address and the day, such as demo-20261221. */
export const DEMO_NEW_PREFIX = "demo-";

/** The address of a copy that is being built: the prefix, the day and maybe the suffix of freeSlug. */
const NEW_COPY = /^demo-\d{8}(-\d+)?$/;

/**
 * An old copy, or a copy whose build failed or stopped, has this address and the day, such as demo-old-20261221. The
 * purge login may delete exactly such a company (migration demo_old_copies), so the two must stay the same.
 */
export const DEMO_OLD_PREFIX = "demo-old-";

/** The time of day, in the time zone of the demo company, after which the worker builds the copy of the day. */
export const DEMO_NIGHTLY_TIME = "03:00";

/** The day of `now` in the time zone of the demo company, as in the addresses: 20261221. */
function dayStamp(now: Date): string {
  return dateInZone(now, DEMO_COMPANY.timeZone).replaceAll("-", "");
}

/** `base`, or `base-2`, `base-3` and so on: the first address no company has. A second build of a day needs it. */
async function freeSlug(tx: Transaction, base: string): Promise<string> {
  const taken = new Set((await tx.tenant.findMany({ where: { slug: { startsWith: base } }, select: { slug: true } })).map((row) => row.slug));
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

/** Gives a copy the address of an old copy, so the purge deletes it. The address is a platform field, like provisioning. */
async function retire(tx: Transaction, id: string, now: Date): Promise<string> {
  const slug = await freeSlug(tx, `${DEMO_OLD_PREFIX}${dayStamp(now)}`);
  await tx.tenant.updateMany({ where: { id, isDemo: true }, data: { slug, updatedAt: now, version: { increment: 1 } } });
  return slug;
}

/**
 * The key of the Postgres advisory lock that every build of the demo company holds from its start to its switch: the
 * build of a release (npm run demo:build) and the nightly build of the worker. So one build runs at a time, and no build
 * moves a copy that another one is building to an old address, where the purge would delete it. test/demo.ts uses
 * 7_011_011 for the address `demo` in tests.
 */
export const DEMO_BUILD_LOCK = 7_011_012;

/** What a build does when another build holds DEMO_BUILD_LOCK: the release waits, the nightly build skips the night. */
export type WhenBusy = "wait" | "skip";

/**
 * Takes DEMO_BUILD_LOCK on a connection of its own, as an advisory lock belongs to its session and the build runs many
 * transactions. Returns the function that ends it, or null when `whenBusy` is skip and another build holds it. The lock
 * ends with the connection too, so a process that stops never keeps it.
 * Cost: one connection for the time of the build, one or two calls of the lock.
 */
/**
 * The connection of DEMO_BUILD_LOCK. It stays idle for the whole build, about 9 minutes, so keepAlive notices a silent
 * drop, and an error of the connection (a restart or failover of the database) is only logged: without a listener,
 * Node would stop the process, in the worker with the events of real companies. The build goes on; its lock ended
 * with the connection.
 */
export function buildLockClient(connectionString: string = config().DATABASE_URL): pg.Client {
  const client = new pg.Client({ connectionString, keepAlive: true });
  client.on("error", (error) => log.warn("The connection of the demo build lock was lost; the build goes on without it", errorFields(error)));
  return client;
}

export async function holdBuildLock(whenBusy: WhenBusy): Promise<(() => Promise<void>) | null> {
  const client = buildLockClient();
  await client.connect();
  try {
    const { rows } = await client.query<{ taken: boolean }>("select pg_try_advisory_lock($1) as taken", [DEMO_BUILD_LOCK]);
    if (!rows[0].taken) {
      if (whenBusy === "skip") {
        log.info("Another build of the demo company runs; this build skips");
        await client.end();
        return null;
      }
      log.info("Another build of the demo company runs; this build waits for it");
      await client.query("select pg_advisory_lock($1)", [DEMO_BUILD_LOCK]);
    }
  } catch (error) {
    await client.end().catch(() => undefined);
    throw error;
  }
  return async () => {
    await client.query("select pg_advisory_unlock($1)", [DEMO_BUILD_LOCK]).catch(() => undefined);
    // A connection that was lost (its error is logged by buildLockClient) may fail to end; the lock is gone with it.
    await client.end().catch(() => undefined);
  };
}

export type RenewResult = { ok: true; id: string; old: string | null } | { ok: false; error: unknown } | { ok: false; skipped: true; error?: undefined };

/**
 * Builds a new copy of the demo company and, when it is complete, gives it the address `demo` in one transaction; the
 * old copy gets `demo-old-<yyyymmdd>`. If the build fails, the old copy stays at `demo`, the unfinished copy gets an
 * address of an old copy, and the error is reported. Copies left by a build that stopped, such as a worker that was
 * replaced, are moved to an old address first. The whole renewal holds DEMO_BUILD_LOCK: while another build holds it,
 * `whenBusy` wait (the default, for a release) waits for it, and skip returns `skipped`. `now` and `withYear` are for tests.
 * Cost: the lock on a connection of its own, the build (about 5,300 commands), then one transaction of three reads and two updates.
 */
export async function renewDemoCompany(options: { bus: EventBus; now?: Date; withYear?: boolean; whenBusy?: WhenBusy }): Promise<RenewResult> {
  const release = await holdBuildLock(options.whenBusy ?? "wait");
  if (!release) return { ok: false, skipped: true };
  try {
    return await renewHoldingLock(options);
  } finally {
    await release();
  }
}

/** renewDemoCompany while this process holds DEMO_BUILD_LOCK. */
async function renewHoldingLock(options: { bus: EventBus; now?: Date; withYear?: boolean }): Promise<RenewResult> {
  const now = options.now ?? new Date();
  const id = newId();
  await asSystem(async (tx) => {
    const copies = await tx.tenant.findMany({ where: { isDemo: true, slug: { startsWith: DEMO_NEW_PREFIX } }, select: { id: true, slug: true } });
    for (const copy of copies.filter((row) => NEW_COPY.test(row.slug))) await retire(tx, copy.id, now);
  });
  try {
    const slug = await asSystem((tx) => freeSlug(tx, `${DEMO_NEW_PREFIX}${dayStamp(now)}`));
    await buildDemoCompany({ id, slug, bus: options.bus, now, withYear: options.withYear });
  } catch (error) {
    await asSystem((tx) => retire(tx, id, now)).catch((cause: unknown) => log.error("The failed demo copy keeps its address", { tenantId: id, ...errorFields(cause) }));
    log.error("The demo company was not built; the old copy stays", { tenantId: id, ...errorFields(error) });
    errorReporter().report(error, { tenantId: id });
    return { ok: false, error };
  }
  const old = await asSystem(async (tx) => {
    // The lock keeps a second switch out until this one ends.
    const current = await tx.$queryRaw<{ id: string }[]>`select id from tenant where slug = ${DEMO_SLUG} for update`;
    const retired = current[0] ? await retire(tx, current[0].id, now) : null;
    await tx.tenant.update({ where: { id }, data: { slug: DEMO_SLUG, updatedAt: now, version: { increment: 1 } } });
    return retired;
  });
  return { ok: true, id, old };
}

/** The last time of day DEMO_NIGHTLY_TIME at or before `now`, in the time zone of the demo company. */
export function lastNightlyTime(now: Date): Date {
  const today = dateInZone(now, DEMO_COMPANY.timeZone);
  const time = zonedToUtcOrThrow(today, DEMO_NIGHTLY_TIME, DEMO_COMPANY.timeZone);
  return time <= now ? time : zonedToUtcOrThrow(addDays(today, -1), DEMO_NIGHTLY_TIME, DEMO_COMPANY.timeZone);
}

/**
 * The key of the row of rate_limit that claims the first copy of a night, when no copy has the address `demo`. Its
 * window starts at the last DEMO_NIGHTLY_TIME, so one caller per night gets it. The worker deletes rows of rate_limit
 * after RATE_LIMIT_KEPT_MS, a day: after a night of 25 hours a second caller may get it in the last hour, which only
 * builds once more.
 */
const FIRST_COPY_KEY = "demo:first-copy";

/**
 * True for the one caller that may build the copy of this night. With a current copy: the copy is older than the last
 * DEMO_NIGHTLY_TIME, and this caller moved its `updated_at` to now. Without one, such as after a release whose build
 * failed or stopped: this caller wrote the row of FIRST_COPY_KEY for this night. A second worker, or a check a minute
 * later, gets false, and so does a failed build, which is tried again the next night.
 * Cost: one conditional update and one read by the unique address; without a current copy one insert more.
 */
export async function claimNightlyRenewal(now: Date): Promise<boolean> {
  const night = lastNightlyTime(now);
  return asSystem(async (tx) => {
    const claimed = await tx.tenant.updateMany({ where: { slug: DEMO_SLUG, isDemo: true, updatedAt: { lt: night } }, data: { updatedAt: now } });
    if (claimed.count === 1) return true;
    if (await tx.tenant.findUnique({ where: { slug: DEMO_SLUG }, select: { id: true } })) return false;
    // The unique key and window let one insert of the night through; the others change nothing.
    const first = await tx.$queryRaw<{ id: string }[]>`
      insert into rate_limit (id, key, window_start, attempts, created_at, updated_at) values (${newId()}::uuid, ${FIRST_COPY_KEY}, ${night}, 1, ${now}, ${now})
      on conflict (key, window_start) do nothing
      returning id`;
    return first.length === 1;
  });
}

let renewing: Promise<RenewResult> | null = null;

/**
 * The nightly job of the worker: claims the copy of this night and starts its build in the background, on an event
 * bus that `newBus` makes for it. It returns true at once when a build started, and never waits for the build: an
 * async function that returned the build would wait for it, and the round of the worker with the emails of logins,
 * the timers and the events of real companies would stop for the whole build (#631, release gate). The bus of its own
 * keeps the places of the job groups of the worker free for the events of real companies. One build runs at a time
 * per process; runningRenewal gives it.
 * Cost: one conditional update per call while no build runs.
 */
export async function renewDemoCompanyIfDue(now: Date, newBus: () => EventBus): Promise<boolean> {
  if (renewing || !(await claimNightlyRenewal(now))) return false;
  log.info("Building the demo company of the night");
  // A release that builds a copy now holds the lock: then this night is skipped, as the release brings a fresh copy.
  renewing = renewDemoCompany({ bus: newBus(), whenBusy: "skip" }).finally(() => {
    renewing = null;
  });
  return true;
}

/** The running build of the nightly job, if any: the worker waits for it when it stops. */
export function runningRenewal(): Promise<RenewResult> | null {
  return renewing;
}
