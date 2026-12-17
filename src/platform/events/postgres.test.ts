import { spawn } from "node:child_process";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createCompany } from "../../../test/companies";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { asSystem, withTenant } from "@/platform/tenancy";
import { eventBusContract } from "./contract";
import type { DomainEvent } from "./index";
import { CLAIM_LEASE_MS, createPostgresEventBus, retryFailedEvent, RETRY_DELAYS_MS } from "./postgres";

// MVP-B5: the postgres adapter of EventBus. All tests that deliver events are in this file, because a delivery takes
// waiting events of every test, and test files run at the same time.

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

const eventOf = (type: string, tenantId = company.id): DomainEvent => ({
  id: newId(),
  type,
  tenantId,
  occurredAt: new Date(),
  entity: { type: "test", id: newId() },
  data: {},
});

eventBusContract("postgres", () => {
  const inner = createPostgresEventBus();
  // Other test files leave events in the same database, and one round takes DELIVERY_BATCH of them. Here a delivery
  // goes on until nothing is left, so the event of the contract is surely among them.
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

/** Delivers until a round delivers nothing, so that the events of other test files are out of the way. */
async function drain(bus: { deliver(now: Date): Promise<number> }, now: Date) {
  while ((await bus.deliver(now)) > 0);
}

describe("postgres event bus", () => {
  async function outbox(id: string) {
    return withTenant(company.id, (tx) => tx.outboxEvent.findUniqueOrThrow({ where: { id } }));
  }

  it("delivers nothing of a rolled back transaction", async () => {
    const bus = createPostgresEventBus();
    const event = eventOf(`test.${newId()}`);
    await withTenant(company.id, async (tx) => {
      await bus.publish(tx, event);
      throw new Error("roll back");
    }).catch(() => undefined);
    expect(await withTenant(company.id, (tx) => tx.outboxEvent.findUnique({ where: { id: event.id } }))).toBeNull();
  });

  it("repeats a failing handler after 10 s, 1 min, 10 min, 1 h and 6 h, then marks the event as failed", async () => {
    const bus = createPostgresEventBus();
    const event = eventOf(`test.${newId()}`);
    let calls = 0;
    bus.on(event.type, async () => {
      calls += 1;
      throw new Error("always fails");
    });
    await withTenant(company.id, (tx) => bus.publish(tx, event));
    let now = new Date();
    await drain(bus, now);
    for (const delay of RETRY_DELAYS_MS) {
      const row = await outbox(event.id);
      expect(row.nextAttemptAt?.getTime()).toBe(now.getTime() + delay);
      // Not before its time.
      await drain(bus, new Date(now.getTime() + delay - 1));
      now = new Date(now.getTime() + delay);
      await drain(bus, now);
    }
    const row = await outbox(event.id);
    expect(calls).toBe(RETRY_DELAYS_MS.length + 1);
    expect(row.failedAt).not.toBeNull();
    expect(row.lastError).toBe("always fails");
    await drain(bus, new Date(now.getTime() + 365 * 86_400_000));
    expect(calls).toBe(RETRY_DELAYS_MS.length + 1);

    // npm run events:retry starts it again.
    expect(await retryFailedEvent(event.id)).toBe(true);
    expect(await outbox(event.id)).toMatchObject({ failedAt: null, attempts: 0, nextAttemptAt: null });
    expect(await retryFailedEvent(newId())).toBe(false);
  });

  // Done when 3.
  it("finishes every handler once after the worker is killed in the middle of 100 events", async () => {
    const type = `test.kill.${newId()}`;
    const events = Array.from({ length: 100 }, () => eventOf(type));
    const bus = createPostgresEventBus();
    await withTenant(company.id, async (tx) => {
      for (const event of events) await bus.publish(tx, event);
    });
    const ids = events.map((event) => event.id);
    const results = async () =>
      Number((await owner.$queryRawUnsafe<{ count: bigint }[]>("select count(*) as count from test_event_result where event_id = any($1::uuid[])", ids))[0].count);

    const worker = spawn(process.execPath, ["--import", "tsx", "test/fixtures/event-worker.ts", type], {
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
});
