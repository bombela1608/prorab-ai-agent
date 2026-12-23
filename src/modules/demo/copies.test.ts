import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
// The staff endpoint first: it loads the modules in the order of the app, which their links to each other need.
import "@/platform/graphql/endpoints";
import { registerHandlers } from "@/handlers";
import { createDatabase } from "@/platform/db";
import { errorReporter } from "@/platform/error-reporter";
import type { FakeErrorReporter } from "@/platform/error-reporter/fake";
import { eventBus, type EventBus } from "@/platform/events";
import { fileStore } from "@/platform/files";
import { newId } from "@/platform/ids";
import { asPurge } from "@/platform/tenancy";
import { fireDueTimers } from "@/platform/transitions/timers";
import { HOUR_MS } from "@/platform/time/units";
import { createCompany } from "../../../test/companies";
import { holdDemoAddress } from "../../../test/demo";
import { claimNightlyRenewal, DEMO_SLUG, lastNightlyTime, renewDemoCompany } from "./copies";
import { purgeOldDemoCopies } from "./purge";

// PILOT-B11, slice B11.4 (#584): a new copy of the demo company replaces the old one at the address `demo` in one
// transaction, a failed build leaves the old copy, and the purge deletes the old copies to their last row and file
// (B11 Done when 5). The adapters of the process are the fakes in memory.
process.env.FILES_ADAPTER = "fake";
process.env.EMAIL_ADAPTER = "fake";
process.env.EVENTS_ADAPTER = "fake";
process.env.EMBEDDINGS_ADAPTER = "fake";
process.env.ERRORS_ADAPTER = "fake";

const owner = createDatabase(inject("ownerDatabaseUrl"));
const database = createDatabase(inject("databaseUrl"));
const purgeLogin = createDatabase(inject("purgeDatabaseUrl"));
/** The two copies: the first build, and the second, which replaces it. */
let first: string;
let second: string;
/** Ends the hold of the address `demo`, which the sessions of identity/demo.test.ts use too. */
let releaseDemoAddress: () => Promise<void>;

afterAll(async () => {
  await releaseDemoAddress?.();
  await Promise.all([owner.$disconnect(), database.$disconnect(), purgeLogin.$disconnect()]);
});

beforeAll(async () => {
  releaseDemoAddress = await holdDemoAddress(inject("ownerDatabaseUrl"));
  registerHandlers(eventBus());
  const yesterday = new Date(Date.now() - 24 * HOUR_MS);
  const built = await renewDemoCompany({ bus: eventBus(), now: yesterday, withYear: false });
  if (!built.ok) throw built.error;
  first = built.id;
  const renewed = await renewDemoCompany({ bus: eventBus(), withYear: false });
  if (!renewed.ok) throw renewed.error;
  second = renewed.id;
}, 600_000);

const slugOf = async (id: string) => (await owner.tenant.findUnique({ where: { id }, select: { slug: true } }))?.slug;

/** Rows of the company in every table with a column tenant_id, by table, and its own row. */
async function rowsOf(id: string): Promise<Record<string, number>> {
  const tables = await owner.$queryRaw<{ name: string }[]>`
    select c.table_name as name from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'tenant_id' and t.table_type = 'BASE TABLE'`;
  const rows: Record<string, number> = {};
  for (const { name } of tables) {
    const [{ n }] = await owner.$queryRawUnsafe<{ n: number }[]>(`select count(*)::int as n from "${name}" where tenant_id = $1::uuid`, id);
    if (n > 0) rows[name] = n;
  }
  if (await owner.tenant.findUnique({ where: { id } })) rows.tenant = 1;
  return rows;
}

describe("the copies of the demo company", () => {
  it("gives the new copy the address demo when it is complete, and the old copy an address of an old copy", async () => {
    const day = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }).replaceAll("-", "");
    expect(await slugOf(second)).toBe(DEMO_SLUG);
    expect(await slugOf(first)).toBe(`demo-old-${day}`);
    // The new copy is complete: the records of the tour are there.
    expect(await owner.salesOrder.count({ where: { tenantId: second, number: "SO-512" } })).toBe(1);
  });

  it("keeps the old copy at demo when a build fails, gives the failed copy an old address and reports the error", async () => {
    const bus = eventBus();
    const stopped: EventBus = Object.assign(Object.create(bus) as EventBus, {
      deliver: async () => {
        throw new Error("The event bus stopped");
      },
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await renewDemoCompany({ bus: stopped, withYear: false });
    expect(result.ok).toBe(false);
    expect(await slugOf(second)).toBe(DEMO_SLUG);
    // The reported copy: another demo company of the test database, such as one that an earlier file left at `demo`,
    // has an old address too.
    const reported = (errorReporter() as FakeErrorReporter).reports.at(-1) as { tenantId: string };
    const failed = await owner.tenant.findUniqueOrThrow({ where: { id: reported.tenantId } });
    expect(failed.isDemo).toBe(true);
    expect([first, second]).not.toContain(failed.id);
    expect(failed.slug).toMatch(/^demo-old-\d{8}-\d+$/);
    vi.restoreAllMocks();
  });

  it("lets one caller build the copy of each night, and none before 03:00", async () => {
    const { updatedAt } = await owner.tenant.findUniqueOrThrow({ where: { id: second } });
    expect(await claimNightlyRenewal(updatedAt)).toBe(false);
    // 25 hours later, at least one 03:00 has passed, also on a day of 23 or 25 hours.
    const later = new Date(updatedAt.getTime() + 25 * HOUR_MS);
    expect(lastNightlyTime(later).getTime()).toBeGreaterThan(updatedAt.getTime());
    expect(await claimNightlyRenewal(later)).toBe(true);
    expect(await claimNightlyRenewal(later)).toBe(false);
    expect(await slugOf(second)).toBe(DEMO_SLUG);
  });

  it("lets one caller build the first copy of a night when no copy has the address demo", async () => {
    // A release whose build failed or stopped leaves no copy at demo; then the worker builds one, once per night.
    // An hour after the last 03:00, so `now` and a minute later are in one night: with the clock of the run, a run in the
    // minute before 03:00 put the minute later in the next night (#732, run 51314798378).
    const night = lastNightlyTime(new Date());
    const now = new Date(night.getTime() + HOUR_MS);
    const claims = { key: "demo:first-copy", windowStart: night };
    await owner.rateLimit.deleteMany({ where: claims });
    await owner.tenant.update({ where: { id: second }, data: { slug: `demo-away-${second.slice(-8)}` } });
    try {
      expect(await claimNightlyRenewal(now)).toBe(true);
      expect(await claimNightlyRenewal(now)).toBe(false);
      expect(await claimNightlyRenewal(new Date(now.getTime() + 60_000))).toBe(false);
    } finally {
      await owner.tenant.update({ where: { id: second }, data: { slug: DEMO_SLUG } });
      await owner.rateLimit.deleteMany({ where: claims });
    }
    // With a copy at demo the row of the first copy plays no part.
    expect(await claimNightlyRenewal(now)).toBe(false);
  });

  it("fires no timer of the demo company on its own; the build, limited to the copy, still fires them", async () => {
    // Timers due in the year 2000, so a round until then takes no timer of another test.
    const due = new Date("2000-01-01T00:00:00Z");
    const company = await createCompany(database);
    const timerOf = (tenantId: string) => ({ id: newId(), tenantId, entityType: "test", entityId: newId(), event: "test_elapsed", fireAt: due });
    const demoTimer = timerOf(second);
    const otherTimer = timerOf(company.id);
    await owner.timer.createMany({ data: [demoTimer, otherTimer] });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const doneAt = async (id: string) => (await owner.timer.findUniqueOrThrow({ where: { id } })).doneAt;

    expect(await fireDueTimers(new Date("2000-01-02T00:00:00Z"))).toBe(1);
    expect(await doneAt(otherTimer.id)).not.toBeNull();
    expect(await doneAt(demoTimer.id)).toBeNull();
    expect(await fireDueTimers(new Date("2000-01-02T00:00:00Z"), { tenantId: second })).toBe(1);
    expect(await doneAt(demoTimer.id)).not.toBeNull();
    vi.restoreAllMocks();
  });
});

describe("npm run demo:purge", () => {
  it("deletes every row and file of the old copies and nothing of the current copy", async () => {
    const old = await owner.tenant.findMany({ where: { isDemo: true, slug: { startsWith: "demo-old-" } }, select: { id: true, slug: true } });
    expect(old.map((copy) => copy.id)).toContain(first);
    expect(await fileStore().folderEmpty(first)).toBe(false);
    const current = await rowsOf(second);
    // Sessions and links of an old copy go too.
    const login = await owner.appUser.findFirstOrThrow({ where: { isDemo: true } });
    await owner.userSession.create({
      data: { id: newId(), subjectType: "app_user", subjectId: login.id, tenantId: first, tokenHash: newId(), lastSeenAt: new Date(), expiresAt: new Date(Date.now() + HOUR_MS) },
    });

    const report = await purgeOldDemoCopies({ purgeDatabase: purgeLogin, database });

    expect(report.copies.sort()).toEqual(old.map((copy) => copy.slug).sort());
    for (const copy of old) {
      expect(await rowsOf(copy.id)).toEqual({});
      expect(await fileStore().folderEmpty(copy.id)).toBe(true);
    }
    expect(await rowsOf(second)).toEqual(current);
    expect(await slugOf(second)).toBe(DEMO_SLUG);
    expect(await fileStore().folderEmpty(second)).toBe(false);
  });

  it("cannot delete a row of the current copy, even when asked", async () => {
    const customers = await owner.customer.count({ where: { tenantId: second } });
    expect(customers).toBeGreaterThan(0);
    const deleted = await asPurge(second, purgeLogin, async (tx) => {
      const rows = await tx.$executeRaw`delete from customer where tenant_id = ${second}::uuid`;
      const company = await tx.$executeRaw`delete from tenant where id = ${second}::uuid`;
      const terms = await tx.$executeRaw`delete from terms_acceptance where tenant_id = ${second}::uuid`;
      return rows + company + terms;
    });
    expect(deleted).toBe(0);
    expect(await owner.customer.count({ where: { tenantId: second } })).toBe(customers);
  });
});
