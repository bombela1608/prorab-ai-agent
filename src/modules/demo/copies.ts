import type { Transaction } from "@/platform/db";
import { errorReporter } from "@/platform/error-reporter";
import type { EventBus } from "@/platform/events";
import { newId } from "@/platform/ids";
import { errorFields, log } from "@/platform/log";
import { DEMO_SLUG } from "@/platform/demo";
import { asSystem } from "@/platform/tenancy";
import { dateInZone } from "@/platform/time/zones";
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

export type RenewResult = { ok: true; id: string; old: string | null } | { ok: false; error: unknown };

/**
 * Builds a new copy of the demo company and, when it is complete, gives it the address `demo` in one transaction; the
 * old copy gets `demo-old-<yyyymmdd>`. If the build fails, the old copy stays at `demo`, the unfinished copy gets an
 * address of an old copy, and the error is reported. Copies left by a build that stopped, such as a worker that was
 * replaced, are moved to an old address first. `now` and `withYear` are for tests.
 * Cost: the build (about 400 commands), then one transaction of three reads and two updates.
 */
export async function renewDemoCompany(options: { bus: EventBus; now?: Date; withYear?: boolean }): Promise<RenewResult> {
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
