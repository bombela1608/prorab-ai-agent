import { spawn } from "node:child_process";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { createCompany } from "../../../test/companies";
import { createLogin, createStaffCompany, staff } from "../../../test/staff";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { createFakeLiveUpdates } from "@/platform/live/fake";
import { createPostgresLiveUpdates } from "@/platform/live/postgres";
import { asSystem, withTenant } from "@/platform/tenancy";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { fireDueTimers } from "@/platform/transitions/timers";
import { eventBusContract } from "./contract";
import { JOB_GROUP_LIMITS, type DomainEvent } from "./index";
import { CLAIM_LEASE_MS, createPostgresEventBus, retryFailedEvent, RETRY_DELAYS_MS, type PostgresEventBus, type PostgresEventBusOptions } from "./postgres";
import { IDLE_PAUSE_MS, startRounds } from "./rounds";
import { WAKE_TENANT_ID, WAKE_TOPIC } from "./wake";

// MVP-B5: the postgres adapter of EventBus. All tests that deliver events are in this file, because a delivery takes
// waiting events of every test, and test files run at the same time.

// Lets a test hold back the first renewal of a hold, as a slow database would (#148). Off, it changes nothing.
const slowRenewal = vi.hoisted(() => ({ delayMs: 0 }));
// Counts reads of the tenant table in system transactions: handling an event must not add one (#325 review).
const systemTenantReads = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/platform/tenancy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/tenancy")>();
  const RENEWAL = "published_at is null and failed_at is null";
  // A helper that reads the status of a company in a transaction of its own counts as such a read too.
  const statusReads = Object.fromEntries(
    Object.entries(actual)
      .filter(([name, value]) => typeof value === "function" && /^company(Status|Statuses)$/.test(name))
      .map(([name, value]) => [name, (...args: unknown[]) => ((systemTenantReads.count += 1), (value as (...a: unknown[]) => unknown)(...args))]),
  );
  return {
    ...actual,
    ...statusReads,
    asSystem: ((run, options) =>
      actual.asSystem(
        (tx) =>
          run(
            new Proxy(tx, {
              get(target, property) {
                const value = Reflect.get(target, property);
                if (property === "tenant") systemTenantReads.count += 1;
                if (property !== "$executeRaw" || slowRenewal.delayMs === 0) return value;
                return async (strings: TemplateStringsArray, ...values: unknown[]) => {
                  const text = strings.join("?");
                  if (text.includes(RENEWAL) && !text.includes("attempts")) {
                    const delay = slowRenewal.delayMs;
                    slowRenewal.delayMs = 0;
                    await new Promise((resolve) => setTimeout(resolve, delay));
                  }
                  return target.$executeRaw(strings, ...values);
                };
              },
            }),
          ),
        options,
      )) as typeof actual.asSystem,
  };
});

const database = createDatabase(inject("databaseUrl"));
const owner = createDatabase(inject("ownerDatabaseUrl"));
let company: { id: string };

beforeAll(async () => {
  company = await createCompany(database);
  await owner.$executeRawUnsafe("create table if not exists test_event_result (event_id uuid primary key)");
  await owner.$executeRawUnsafe("grant select, insert on test_event_result to app_system, app_runtime");
});

afterAll(async () => {
  await database.$disconnect();
  await owner.$disconnect();
});

const outboxOf = (id: string) => withTenant(company.id, (tx) => tx.outboxEvent.findUniqueOrThrow({ where: { id } }));

const eventOf = (type: string, tenantId = company.id): DomainEvent => ({
  id: newId(),
  type,
  tenantId,
  occurredAt: new Date(),
  entity: { type: "test", id: newId() },
  data: {},
});

/**
 * A bus that takes only the events of these companies of this file. The outbox is shared with the other test files that
 * run at the same time. A bus without a handler for their events would mark them delivered, and a file that delivers its
 * own events later finds none: knowledge.test.ts lost the reading of a document so.
 */
function ownBus(options: PostgresEventBusOptions = {}, tenantIds: readonly string[] = [company.id]): PostgresEventBus {
  const bus = createPostgresEventBus(options);
  const each = async (only: { tenantId?: string }, run: (tenantId: string) => Promise<number>) => {
    let total = 0;
    for (const tenantId of only.tenantId ? [only.tenantId] : tenantIds) total += await run(tenantId);
    return total;
  };
  return {
    ...bus,
    deliver: (now, only = {}) => each(only, (tenantId) => bus.deliver(now, { ...only, tenantId })),
    start: (now, options = {}) => each(options, (tenantId) => bus.start(now, { ...options, tenantId })),
  };
}

eventBusContract("postgres", () => {
  const inner = ownBus();
  // Earlier tests of this file leave events of its company, and one round takes a few of them per group. Here a
  // delivery goes on until nothing is left, so the event of the contract is surely among them.
  const bus: typeof inner = {
    ...inner,
    async deliver(now) {
      let total = 0;
      for (let delivered = await inner.deliver(now); delivered > 0; delivered = await inner.deliver(now)) total += delivered;
      return total;
    },
  };
  return {
    bus,
    // The contract makes events with invented companies; here they belong to a real one, as row-level security requires.
    committed: (run) =>
      withTenant(company.id, (tx) =>
        run(
          new Proxy(tx, {
            get(target, property) {
              if (property !== "outboxEvent") return Reflect.get(target, property);
              type Data = Parameters<typeof target.outboxEvent.create>[0]["data"];
              return { create: ({ data }: { data: Data }) => target.outboxEvent.create({ data: { ...data, tenantId: company.id } as Data }) };
            },
          }),
        ),
      ),
  };
});

/** Delivers until a round delivers nothing, so that the earlier events of this file are out of the way. */
async function drain(bus: { deliver(now: Date): Promise<number> }, now: Date) {
  while ((await bus.deliver(now)) > 0);
}

describe("postgres event bus", () => {
  async function outbox(id: string) {
    return withTenant(company.id, (tx) => tx.outboxEvent.findUniqueOrThrow({ where: { id } }));
  }

  it("of this file leave the events of other companies to their own test files", async () => {
    const other = await createCompany(database);
    const event = eventOf(`test.${newId()}`, other.id);
    await withTenant(other.id, (tx) => createPostgresEventBus().publish(tx, event));
    const bus = ownBus();
    await drain(bus, new Date());
    await bus.start(new Date());
    await bus.idle();
    expect((await owner.outboxEvent.findUniqueOrThrow({ where: { id: event.id } })).publishedAt).toBeNull();
  });

  it("delivers nothing of a rolled back transaction", async () => {
    const bus = ownBus();
    const event = eventOf(`test.${newId()}`);
    await withTenant(company.id, async (tx) => {
      await bus.publish(tx, event);
      throw new Error("roll back");
    }).catch(() => undefined);
    expect(await withTenant(company.id, (tx) => tx.outboxEvent.findUnique({ where: { id: event.id } }))).toBeNull();
  });

  it("repeats a failing handler after 10 s, 1 min, 10 min, 1 h and 6 h, then marks the event as failed", async () => {
    const bus = ownBus();
    const event = eventOf(`test.${newId()}`);
    let calls = 0;
    bus.on(event.type, async () => {
      calls += 1;
      throw new Error("The invoice for anna@customer.example always fails");
    });
    await withTenant(company.id, (tx) => bus.publish(tx, event));
    let now = new Date();
    await drain(bus, now);
    for (const delay of RETRY_DELAYS_MS) {
      const row = await outbox(event.id);
      // The delay counts from the end of the failed job, which took a few milliseconds.
      const next = row.nextAttemptAt!.getTime();
      expect(next - now.getTime()).toBeGreaterThanOrEqual(delay);
      expect(next - now.getTime()).toBeLessThan(delay + 5_000);
      // Not before its time.
      await drain(bus, new Date(next - 1));
      now = new Date(next);
      await drain(bus, now);
    }
    const row = await outbox(event.id);
    expect(calls).toBe(RETRY_DELAYS_MS.length + 1);
    expect(row.failedAt).not.toBeNull();
    // Name and code only: the message of a handler may hold personal data (#148).
    expect(row.lastError).toBe("Error");
    await drain(bus, new Date(now.getTime() + 365 * 86_400_000));
    expect(calls).toBe(RETRY_DELAYS_MS.length + 1);

    // npm run events:retry starts it again.
    expect(await retryFailedEvent(event.id)).toBe(true);
    expect(await outbox(event.id)).toMatchObject({ failedAt: null, attempts: 0, nextAttemptAt: null });
    expect(await retryFailedEvent(newId())).toBe(false);
  });

  it("gives only the events of one company when delivery is limited to it", async () => {
    const mine = await createCompany(database);
    const bus = ownBus({}, [company.id, mine.id]);
    const type = `test.${newId()}`;
    const seen: string[] = [];
    bus.on(type, async (event) => void seen.push(event.tenantId));
    await withTenant(company.id, (tx) => bus.publish(tx, eventOf(type)));
    await withTenant(mine.id, (tx) => bus.publish(tx, eventOf(type, mine.id)));
    while ((await bus.deliver(new Date(), { tenantId: mine.id })) > 0);
    expect(seen).toEqual([mine.id]);
    await drain(bus, new Date());
    expect(seen).toEqual([mine.id, company.id]);
  });

  it("reports as waiting only an event that is due, from the time it became due", async () => {
    const own = await createCompany(database);
    const bus = ownBus({}, [own.id]);
    const event = eventOf(`test.${newId()}`, own.id);
    bus.on(event.type, async () => {
      throw new Error("fails once");
    });
    await withTenant(own.id, (tx) => bus.publish(tx, event));
    const published = (await withTenant(own.id, (tx) => tx.outboxEvent.findUniqueOrThrow({ where: { id: event.id } }))).createdAt.getTime();
    // Delivered at once, it fails and waits RETRY_DELAYS_MS[0] for its next try: the worker is not stuck.
    await drain(bus, new Date(published));
    const due = (await withTenant(own.id, (tx) => tx.outboxEvent.findUniqueOrThrow({ where: { id: event.id } }))).nextAttemptAt!.getTime();
    expect(await bus.oldestWaitingMs(new Date(due - 1_000), { tenantId: own.id })).toBeNull();
    // Due but not taken: it waits since it became due, not since it was published.
    expect(await bus.oldestWaitingMs(new Date(due + 3_000), { tenantId: own.id })).toBe(3_000);
  });

  it("marks an event as failed whose handler stops the worker at every try, instead of trying it forever", async () => {
    const event = eventOf(`test.crash.${newId()}`);
    await withTenant(company.id, (tx) => ownBus().publish(tx, event));
    let runs = 0;
    let at = Date.now();
    // Each try runs in a worker that never ends it, as one that dies in the handler. The next worker comes when the hold ends.
    for (let attempt = 1; attempt <= RETRY_DELAYS_MS.length + 2; attempt += 1) {
      const dying = ownBus({ renewEveryMs: 3_600_000 });
      dying.on(event.type, () => ((runs += 1), new Promise<void>(() => {})), { group: "ai" });
      await dying.start(new Date(at));
      at += CLAIM_LEASE_MS + 1_000;
      if (attempt <= RETRY_DELAYS_MS.length + 1) await expect.poll(() => runs).toBe(attempt);
    }
    await expect.poll(async () => (await outbox(event.id)).failedAt).not.toBeNull();
    expect(runs).toBe(RETRY_DELAYS_MS.length + 1);
    expect((await outbox(event.id)).lastError).toBe("WorkerStoppedError");
  });

  it("counts the delay of a repeat from the end of a long job, not from its start", async () => {
    const bus = ownBus();
    const event = eventOf(`test.${newId()}`);
    const jobMs = 1_500;
    bus.on(event.type, async () => {
      await new Promise((resolve) => setTimeout(resolve, jobMs));
      throw new Error("fails after a while");
    });
    await withTenant(company.id, (tx) => bus.publish(tx, event));
    const now = new Date();
    await drain(bus, now);
    expect((await outbox(event.id)).nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(now.getTime() + jobMs + RETRY_DELAYS_MS[0]);
  });

  /** How early a Node timer may fire, measured by Date.now(), which rounds to whole milliseconds. */
  const TIMER_SLACK_MS = 1;

  // #148: a hung handler, such as one on a dead socket, held its place until the worker restarted.
  it("ends a handler that runs longer than the time limit of its group, frees its place and tries it again later", async () => {
    const limitMs = 300;
    const bus = ownBus({ timeLimitsMs: { ai: limitMs } });
    const event = eventOf(`test.${newId()}`);
    let calls = 0;
    bus.on(event.type, () => ((calls += 1), new Promise<void>(() => {})), { group: "ai" });
    await withTenant(company.id, (tx) => bus.publish(tx, event));
    const now = new Date();
    const started = Date.now();
    await bus.deliver(now);
    expect(Date.now() - started).toBeLessThan(limitMs + 5_000);
    const row = await outbox(event.id);
    expect(row).toMatchObject({ lastError: "HandlerTimeoutError", publishedAt: null, failedAt: null });
    // A timer may fire up to a millisecond before the clock shows its time has passed (seen on CI).
    expect(row.nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(now.getTime() + limitMs + RETRY_DELAYS_MS[0] - TIMER_SLACK_MS);
    // The place is free: the next try runs.
    await bus.deliver(row.nextAttemptAt!);
    expect(calls).toBe(2);
  });

  it("waits for every renewal of the hold before it saves the result", async () => {
    const renewEveryMs = 20;
    const bus = ownBus({ renewEveryMs });
    const event = eventOf(`test.${newId()}`);
    bus.on(event.type, async () => {
      await new Promise((resolve) => setTimeout(resolve, renewEveryMs * 5));
      throw new Error("fails");
    }, { group: "ai" });
    await withTenant(company.id, (tx) => bus.publish(tx, event));
    // The first renewal lands long after the later ones and after the end of the job.
    const delayMs = 1_000;
    slowRenewal.delayMs = delayMs;
    const now = new Date();
    await bus.deliver(now);
    slowRenewal.delayMs = 0;
    // Long enough for a renewal that was not waited for to land.
    await new Promise((resolve) => setTimeout(resolve, delayMs * 2));
    const next = (await outbox(event.id)).nextAttemptAt!.getTime();
    // The retry waits its delay from the end of the job, not a whole hold.
    expect(next - now.getTime()).toBeLessThan(RETRY_DELAYS_MS[0] + 5_000);
  });

  // Done when 3.
  it("finishes every handler once after the worker is killed in the middle of 100 events", async () => {
    const type = `test.kill.${newId()}`;
    const events = Array.from({ length: 100 }, () => eventOf(type));
    const bus = ownBus();
    await withTenant(company.id, async (tx) => {
      for (const event of events) await bus.publish(tx, event);
    });
    const ids = events.map((event) => event.id);
    const results = async () =>
      Number((await owner.$queryRawUnsafe<{ count: bigint }[]>("select count(*) as count from test_event_result where event_id = any($1::uuid[])", ids))[0].count);

    const worker = spawn(process.execPath, ["--import", "tsx", "test/fixtures/event-worker.ts", type, company.id], {
      env: { ...process.env, DATABASE_URL: inject("databaseUrl") },
      stdio: "ignore",
    });
    while ((await results()) < 30) await new Promise((resolve) => setTimeout(resolve, 20));
    worker.kill("SIGKILL");
    await new Promise((resolve) => worker.once("exit", resolve));
    const atKill = await results();
    expect(atKill).toBeLessThan(100);

    // A new worker takes the events of the dead one when their hold ends.
    bus.on(type, async (event) => {
      await asSystem((tx) => tx.$executeRaw`insert into test_event_result (event_id) values (${event.id}::uuid) on conflict do nothing`);
    });
    const later = new Date(Date.now() + CLAIM_LEASE_MS + 1000);
    while ((await bus.deliver(later)) > 0);
    expect(await results()).toBe(100);
    const waiting = await withTenant(company.id, (tx) => tx.outboxEvent.count({ where: { eventType: type, publishedAt: null } }));
    expect(waiting).toBe(0);
  }, 60_000);

  it("renews the hold of a running job, so no other worker takes it", async () => {
    const renewEveryMs = 50;
    const bus = ownBus({ renewEveryMs });
    const event = eventOf(`test.${newId()}`);
    let open = () => {};
    const opened = new Promise<void>((resolve) => (open = resolve));
    bus.on(event.type, () => opened, { group: "ai" });
    await withTenant(company.id, (tx) => bus.publish(tx, event));
    const now = new Date();
    const started = Date.now();
    await bus.start(now);
    const first = (await outbox(event.id)).nextAttemptAt!.getTime();
    // The claim holds it for CLAIM_LEASE_MS from now. A renewal may land before this read, as when the whole suite runs
    // beside it; it holds it from now plus the time that passed.
    expect(first).toBeGreaterThanOrEqual(now.getTime() + CLAIM_LEASE_MS);
    expect(first).toBeLessThanOrEqual(now.getTime() + CLAIM_LEASE_MS + (Date.now() - started));
    await new Promise((resolve) => setTimeout(resolve, renewEveryMs * 4));
    expect((await outbox(event.id)).nextAttemptAt!.getTime()).toBeGreaterThan(first);

    const other = ownBus();
    let taken = 0;
    other.on(event.type, async () => void (taken += 1), { group: "ai" });
    await other.deliver(new Date(first));
    expect(taken).toBe(0);
    open();
    await bus.idle();
    expect((await outbox(event.id)).publishedAt).not.toBeNull();
  });

  // PILOT-B1, done when 6.
  it("runs a job that calls an outside service again within 3 minutes after its worker was killed", async () => {
    const type = `test.outside.${newId()}`;
    const event = eventOf(type);
    const bus = ownBus();
    await withTenant(company.id, (tx) => bus.publish(tx, event));
    const started = async () =>
      Number((await owner.$queryRawUnsafe<{ count: bigint }[]>("select count(*) as count from test_event_result where event_id = $1::uuid", event.id))[0].count);

    const worker = spawn(process.execPath, ["--import", "tsx", "test/fixtures/event-worker.ts", type, company.id, "outside"], {
      env: { ...process.env, DATABASE_URL: inject("databaseUrl") },
      stdio: "ignore",
    });
    while ((await started()) === 0) await new Promise((resolve) => setTimeout(resolve, 20));
    worker.kill("SIGKILL");
    await new Promise((resolve) => worker.once("exit", resolve));
    const killedAt = Date.now();

    let runs = 0;
    bus.on(type, async () => void (runs += 1), { group: "ai" });
    await drain(bus, new Date(killedAt));
    expect(runs).toBe(0);
    // The next round after the hold ends takes it: at most one pause later.
    const again = killedAt + CLAIM_LEASE_MS + IDLE_PAUSE_MS;
    expect(again - killedAt).toBeLessThanOrEqual(3 * 60_000);
    await drain(bus, new Date(again));
    expect(runs).toBe(1);
    expect((await outbox(event.id)).publishedAt).not.toBeNull();
  }, 60_000);

  it("wakes a listener of LiveUpdates when the transaction of an event commits, not before", async () => {
    const live = createPostgresLiveUpdates(inject("databaseUrl"));
    const event = eventOf(`test.${newId()}`);
    // Other test files publish events at the same time, so only the message of this event counts.
    let wakes = 0;
    const stop = await live.listen(WAKE_TENANT_ID, WAKE_TOPIC, (message) => void (message.id === event.id && (wakes += 1)));
    const bus = ownBus();
    await withTenant(company.id, async (tx) => {
      await bus.publish(tx, event);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(wakes).toBe(0);
    });
    const started = Date.now();
    while (wakes === 0 && Date.now() - started < 2_000) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(wakes).toBe(1);
    await stop();
    await live.close();
  });
});

describe("a company that is being deleted (#325)", () => {
  it("costs no extra transaction per event: the status of the company comes with the claim", async () => {
    const bus = ownBus();
    const type = `test.${newId()}`;
    let handled = 0;
    bus.on(type, async () => void (handled += 1));
    await drain(bus, new Date());
    for (let index = 0; index < 10; index++) await withTenant(company.id, (tx) => bus.publish(tx, eventOf(type)));
    systemTenantReads.count = 0;
    await drain(bus, new Date());
    expect(handled).toBe(10);
    expect(systemTenantReads.count).toBe(0);
  });

  it("runs no handler of its events and fires none of its timers; a closing company still runs both", async () => {
    const statusOf = (tenantId: string, status: string) => owner.tenant.update({ where: { id: tenantId }, data: { status } });
    const purging = await createCompany(database);
    const closing = await createCompany(database);
    const bus = ownBus({}, [purging.id, closing.id]);
    const type = `test.${newId()}`;
    const handled: string[] = [];
    bus.on(type, async (event) => void handled.push(event.tenantId));
    const purgingEvent = eventOf(type, purging.id);
    const closingEvent = eventOf(type, closing.id);
    await withTenant(purging.id, (tx) => bus.publish(tx, purgingEvent));
    await withTenant(closing.id, (tx) => bus.publish(tx, closingEvent));
    const due = new Date(Date.now() - 1000);
    const timerOf = (tenantId: string) => ({ id: newId(), tenantId, entityType: "test", entityId: newId(), event: "test_elapsed", fireAt: due });
    const purgingTimer = timerOf(purging.id);
    const closingTimer = timerOf(closing.id);
    // A timer of the company itself still fires, as its events still run.
    const companyTimer = { ...timerOf(purging.id), entityType: "tenant", entityId: purging.id };
    await owner.timer.createMany({ data: [purgingTimer, closingTimer, companyTimer] });
    await statusOf(purging.id, "purging");
    await statusOf(closing.id, "closing");

    await drain(bus, new Date());
    expect(handled).toEqual([closing.id]);
    // The event is done, so it is not tried again.
    expect((await owner.outboxEvent.findUniqueOrThrow({ where: { id: purgingEvent.id } })).publishedAt).not.toBeNull();

    expect(await fireDueTimers(new Date(), { tenantId: purging.id })).toBe(1);
    expect((await owner.timer.findUniqueOrThrow({ where: { id: purgingTimer.id } })).doneAt).toBeNull();
    expect((await owner.timer.findUniqueOrThrow({ where: { id: companyTimer.id } })).doneAt).not.toBeNull();
    expect(await fireDueTimers(new Date(), { tenantId: closing.id })).toBe(1);
    expect((await owner.timer.findUniqueOrThrow({ where: { id: closingTimer.id } })).doneAt).not.toBeNull();
  });
});

describe("a copy of the demo company in build (PILOT-B11)", () => {
  it("runs none of its events in a round of the worker; the build, limited to the copy, runs them", async () => {
    // A release builds the copy while the worker of the old version runs: that worker must leave it alone. Its timers
    // wait too, as src/modules/demo/copies.test.ts shows.
    const copy = await createCompany(database);
    await owner.tenant.update({ where: { id: copy.id }, data: { isDemo: true, slug: `demo-${newId().slice(-8)}` } });
    const bus = createPostgresEventBus();
    const type = `test.${newId()}`;
    const handled: string[] = [];
    bus.on(type, async (event) => void handled.push(event.tenantId));
    const copyEvent = eventOf(type, copy.id);
    await withTenant(copy.id, (tx) => bus.publish(tx, copyEvent));
    await withTenant(company.id, (tx) => bus.publish(tx, eventOf(type)));

    await drain(bus, new Date());
    expect(handled).toEqual([company.id]);
    expect((await owner.outboxEvent.findUniqueOrThrow({ where: { id: copyEvent.id } })).claimedAt).toBeNull();

    while ((await bus.deliver(new Date(), { tenantId: copy.id })) > 0);
    expect(handled).toEqual([company.id, copy.id]);
  });
});

describe("the postgres event bus with other adapters and workers", () => {
  // #107: the wake went out as a postgres NOTIFY whatever LIVE_ADAPTER said, so another adapter never heard it.
  it("wakes through the LiveUpdates adapter it is given", async () => {
    const live = createFakeLiveUpdates();
    const event = eventOf(`test.${newId()}`);
    const woken: string[] = [];
    const stop = await live.listen(WAKE_TENANT_ID, WAKE_TOPIC, (message) => void woken.push(message.id));
    await withTenant(company.id, (tx) => ownBus({ live }).publish(tx, event));
    expect(woken).toEqual([event.id]);
    await stop();
  });

  // #107: the limit of 1 of the knowledge group held per worker only; two workers read two documents at once.
  it("runs one job of the knowledge group at a time across two workers", async () => {
    const type = `test.knowledge.${newId()}`;
    let running = 0;
    let most = 0;
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const workers = [ownBus(), ownBus()];
    for (const bus of workers) {
      bus.on(
        type,
        async () => {
          running += 1;
          most = Math.max(most, running);
          await released;
          running -= 1;
        },
        { group: "knowledge" },
      );
    }
    const events = [eventOf(type), eventOf(type)];
    await withTenant(company.id, async (tx) => {
      for (const event of events) await workers[0].publish(tx, event);
    });
    const now = new Date();
    const started = await Promise.all(workers.map((bus) => bus.start(now, { groups: ["knowledge"] })));
    expect(started.reduce((sum, count) => sum + count, 0)).toBe(1);
    release();
    await Promise.all(workers.map((bus) => bus.idle()));
    expect(most).toBe(1);
    // With the first job done, the second document is taken.
    await Promise.all(workers.map((bus) => bus.start(new Date(), { groups: ["knowledge"] })));
    await Promise.all(workers.map((bus) => bus.idle()));
    for (const event of events) expect((await outboxOf(event.id)).publishedAt).not.toBeNull();
  });
});

// PILOT-B1, done when 5.
describe("the worker with slow jobs", () => {
  const MINUTE_MS = 60_000;
  /** The longest time from the end of a hold until its timer has freed it. */
  const FREED_WITHIN_MS = 5_000;

  it("frees a held time within 5 seconds of its end while 10 AI answers and one document of 500 passages run", async () => {
    const founder = await createLogin(owner, "Wanda Worker");
    const shop = await createStaffCompany(owner, founder);
    const location = await owner.location.findFirstOrThrow({ where: { tenantId: shop.id } });
    const allDay = [{ from: "00:00", to: "24:00" }];
    const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, allDay]));
    await owner.location.update({ where: { id: location.id }, data: { businessHours: { weekly, exceptions: [] } } });
    const employeeId = newId();
    await owner.employee.create({ data: { id: employeeId, tenantId: shop.id, fullName: "Hugo Held" } });
    // Noon in the zone of the company two days ahead: an hour from now could end after midnight, on the next day.
    const startsAt = zonedToUtcOrThrow(dateInZone(new Date(Date.now() + 2 * 24 * 60 * MINUTE_MS), location.timeZone), "12:00", location.timeZone);
    const answer = await staff(
      shop.slug,
      founder.cookie,
      "mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id } errors { code } } }",
      { input: { kind: "ON_PREMISES", startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 60 * MINUTE_MS).toISOString(), locationId: location.id, employeeIds: [employeeId] } },
    );
    expect(answer.data!.appointmentHold.errors).toEqual([]);
    const holdId = answer.data!.appointmentHold.appointment.id as string;

    const bus = ownBus({}, [shop.id]);
    let open = () => {};
    const opened = new Promise<void>((resolve) => (open = resolve));
    let answering = 0;
    let reading = 0;
    const answerType = `test.ai.${newId()}`;
    const documentType = `test.knowledge.${newId()}`;
    bus.on(answerType, async () => {
      answering += 1;
      await opened;
    }, { group: "ai" });
    // Stands for reading and splitting a document of 500 passages: it ends only when the test opens the gate.
    bus.on(documentType, async () => {
      reading += 1;
      await opened;
    }, { group: "knowledge" });
    await withTenant(shop.id, async (tx) => {
      for (let i = 0; i < JOB_GROUP_LIMITS.ai; i += 1) await bus.publish(tx, eventOf(answerType, shop.id));
      await bus.publish(tx, eventOf(documentType, shop.id));
    });

    const rounds = startRounds(bus, async (now) => (await fireDueTimers(now, { tenantId: shop.id })) > 0);
    try {
      const started = Date.now();
      while ((answering < JOB_GROUP_LIMITS.ai || reading < 1) && Date.now() - started < FREED_WITHIN_MS) await new Promise((resolve) => setTimeout(resolve, 20));
      expect([answering, reading]).toEqual([JOB_GROUP_LIMITS.ai, 1]);

      // The hold ends now; its timer is due at the same time.
      const end = new Date();
      await owner.appointment.update({ where: { id: holdId }, data: { holdExpiresAt: end } });
      await owner.timer.updateMany({ where: { entityId: holdId }, data: { fireAt: end } });
      const status = async () => (await owner.appointment.findUniqueOrThrow({ where: { id: holdId } })).status;
      while ((await status()) === "held" && Date.now() - end.getTime() <= FREED_WITHIN_MS) await new Promise((resolve) => setTimeout(resolve, 50));
      expect(await status()).toBe("cancelled");
      expect(Date.now() - end.getTime()).toBeLessThanOrEqual(FREED_WITHIN_MS);
      expect([answering, reading]).toEqual([JOB_GROUP_LIMITS.ai, 1]);
    } finally {
      open();
      await rounds.stop();
    }
  }, 60_000);
});
