import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { createCompany } from "../../../test/companies";
import { clean, EXPIRED_KEPT_MS, HANDLED_KEPT_MS } from "@/platform/cleaning";
import { countAttempt, RATE_LIMIT_KEPT_MS } from "@/platform/rate-limit";
import { executeCommand, defineCommand, ok, type CommandScope } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import { createDatabase } from "@/platform/db";
import type { GraphQLContext } from "@/platform/graphql/context";
import { newId } from "@/platform/ids";
import * as tenancy from "@/platform/tenancy";
import { asSystem, withTenant } from "@/platform/tenancy";
import { z } from "zod";
import { addHistorySubject, history } from "./history";
import { created, CREATED_EVENT, mustTransition, startTimer, TENANT, transition, WORKFLOWS, type Workflow } from "./index";
import { fireDueTimers } from "./timers";

// MVP-B5: status changes, history, timers and cleaning, against a real PostgreSQL.

const database = createDatabase(inject("databaseUrl"));
const owner = createDatabase(inject("ownerDatabaseUrl"));

// A table only for these tests, made a company table as every migration does.
const WIDGET = "test_widget";

/** a --go--> b, a --stop--> c, b --stop--> c. `stop` from a needs the value `allowed`. */
const WIDGETS: Workflow = {
  machine: WIDGET,
  initial: "a",
  rows: [
    { from: "a", event: "go", to: "b" },
    {
      from: "a",
      event: "stop",
      to: "c",
      guard: async ({ data }) => (data.values?.allowed ? null : { code: "GUARD_FAILED", reason: "not_allowed", message: "Not allowed." }),
    },
    { from: "b", event: "stop", to: "c" },
  ],
};

let alpha: { id: string };
let beta: { id: string };

const scopeOf = (tx: CommandScope["tx"], tenantId: string, now = new Date()): CommandScope => ({
  tx,
  tenantId,
  actor: { type: "member", id: newId() },
  requestId: newId(),
  now,
  can: () => true,
});

async function newWidget(tenantId: string, status = "a"): Promise<string> {
  const id = newId();
  await withTenant(tenantId, async (tx) => {
    await tx.$executeRawUnsafe(`insert into ${WIDGET} (id, tenant_id, status) values ($1::uuid, $2::uuid, $3)`, id, tenantId, status);
    await created(scopeOf(tx, tenantId), { workflow: WIDGETS, id });
  });
  return id;
}

async function statusOf(tenantId: string, id: string): Promise<string> {
  return withTenant(tenantId, async (tx) => (await tx.$queryRawUnsafe<{ status: string }[]>(`select status from ${WIDGET} where id = $1::uuid`, id))[0].status);
}

async function historyOf(tenantId: string, id: string) {
  return withTenant(tenantId, (tx) => tx.stateTransition.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } }));
}

beforeAll(async () => {
  await owner.$executeRawUnsafe(`create table if not exists ${WIDGET} (
    id uuid primary key, tenant_id uuid not null references tenant (id), status text not null,
    version integer not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now())`);
  await owner.$executeRawUnsafe(`select apply_tenant_policy('${WIDGET}')`).catch(() => undefined);
  alpha = await createCompany(database);
  beta = await createCompany(database);
});

afterAll(async () => {
  await database.$disconnect();
  await owner.$disconnect();
});

describe("transition", () => {
  it("changes the status and saves history and event in one transaction", async () => {
    const id = await newWidget(alpha.id);
    const result = await withTenant(alpha.id, (tx) => transition(scopeOf(tx, alpha.id), { workflow: WIDGETS, id }, "go", { reason: "test" }));
    expect(result).toMatchObject({ ok: true, from: "a", to: "b", repeated: false });
    expect(await statusOf(alpha.id, id)).toBe("b");
    const rows = await historyOf(alpha.id, id);
    expect(rows.map((row) => [row.fromState, row.event, row.toState])).toEqual([
      [null, CREATED_EVENT, "a"],
      ["a", "go", "b"],
    ]);
    const events = await withTenant(alpha.id, (tx) => tx.outboxEvent.findMany({ where: { entityId: id }, orderBy: { createdAt: "asc" } }));
    expect(events.map((event) => event.eventType)).toEqual([`${WIDGET}.created`, `${WIDGET}.go`]);
  });

  it("refuses an event without a row for the status with INVALID_TRANSITION", async () => {
    const id = await newWidget(alpha.id, "c");
    const result = await withTenant(alpha.id, (tx) => transition(scopeOf(tx, alpha.id), { workflow: WIDGETS, id }, "go"));
    expect(result).toEqual({ ok: false, errors: [expect.objectContaining({ code: "INVALID_TRANSITION" })] });
    expect(await statusOf(alpha.id, id)).toBe("c");
  });

  it("refuses an unmet guard with GUARD_FAILED and its reason", async () => {
    const id = await newWidget(alpha.id);
    const result = await withTenant(alpha.id, (tx) => transition(scopeOf(tx, alpha.id), { workflow: WIDGETS, id }, "stop"));
    expect(result).toEqual({ ok: false, errors: [{ code: "GUARD_FAILED", reason: "not_allowed", message: "Not allowed." }] });
    const allowed = await withTenant(alpha.id, (tx) => transition(scopeOf(tx, alpha.id), { workflow: WIDGETS, id }, "stop", { values: { allowed: true } }));
    expect(allowed).toMatchObject({ ok: true, to: "c" });
  });

  it("returns the earlier result for the same event id and changes nothing", async () => {
    const id = await newWidget(alpha.id);
    const eventId = newId();
    const first = await withTenant(alpha.id, (tx) => transition(scopeOf(tx, alpha.id), { workflow: WIDGETS, id }, "go", { eventId }));
    const again = await withTenant(alpha.id, (tx) => transition(scopeOf(tx, alpha.id), { workflow: WIDGETS, id }, "go", { eventId }));
    expect(first).toMatchObject({ ok: true, repeated: false });
    expect(again).toMatchObject({ ok: true, from: "a", to: "b", repeated: true });
    expect((await historyOf(alpha.id, id)).length).toBe(2);
  });

  // #137: the earlier row was looked for before the lock, so the second of two sends at once found none.
  it("returns the earlier result for the same event id sent twice at the same time", async () => {
    const id = await newWidget(alpha.id);
    const eventId = newId();
    const send = () =>
      withTenant(alpha.id, async (tx) => {
        const result = await transition(scopeOf(tx, alpha.id), { workflow: WIDGETS, id }, "go", { eventId });
        await new Promise((resolve) => setTimeout(resolve, 100));
        return result;
      }, { database });
    const results = await Promise.all([send(), send()]);
    expect(results.map((result) => result.ok && result.repeated).sort()).toEqual([false, true]);
    expect((await historyOf(alpha.id, id)).length).toBe(2);
  });

  // #137: one event id with another event answered ok and did nothing.
  it("refuses an event id that was used for another event", async () => {
    const id = await newWidget(alpha.id, "a");
    const eventId = newId();
    await withTenant(alpha.id, (tx) => transition(scopeOf(tx, alpha.id), { workflow: WIDGETS, id }, "go", { eventId }));
    const other = await withTenant(alpha.id, (tx) => transition(scopeOf(tx, alpha.id), { workflow: WIDGETS, id }, "stop", { eventId }));
    expect(other).toEqual({ ok: false, errors: [expect.objectContaining({ code: "CONFLICT", reason: "event_id_reused" })] });
    expect(await statusOf(alpha.id, id)).toBe("b");
  });

  it("refuses an old version with CONFLICT", async () => {
    const id = await newWidget(alpha.id);
    const result = await withTenant(alpha.id, (tx) => transition(scopeOf(tx, alpha.id), { workflow: WIDGETS, id }, "go", { version: 7 }));
    expect(result).toEqual({ ok: false, errors: [expect.objectContaining({ code: "CONFLICT", reason: "version_old" })] });
  });

  // Done when 2.
  it("applies one of two different events at the same time and checks the other against the new status", async () => {
    const id = await newWidget(alpha.id);
    const send = (event: string) =>
      withTenant(alpha.id, async (tx) => {
        const result = await transition(scopeOf(tx, alpha.id), { workflow: WIDGETS, id }, event, { values: { allowed: true } });
        // Holds the lock a little, so the other event really waits for it.
        await new Promise((resolve) => setTimeout(resolve, 100));
        return result;
      }, { database });
    const [go, stop] = await Promise.all([send("go"), send("stop")]);
    const rows = await historyOf(alpha.id, id);
    const final = await statusOf(alpha.id, id);
    if (rows[1].event === "go") {
      // go came first: stop then runs from b, where it has its own row.
      expect(go).toMatchObject({ ok: true, from: "a", to: "b" });
      expect(stop).toMatchObject({ ok: true, from: "b", to: "c" });
    } else {
      // stop came first: go finds c, where it has no row.
      expect(stop).toMatchObject({ ok: true, from: "a", to: "c" });
      expect(go).toEqual({ ok: false, errors: [expect.objectContaining({ code: "INVALID_TRANSITION" })] });
    }
    expect(final).toBe("c");
  });

  // Done when 5.
  it("leaves the first record unchanged when the second refuses the event of an effect", async () => {
    const second = await newWidget(alpha.id, "c");
    const first = await newWidget(alpha.id);
    const chained: Workflow = {
      ...WIDGETS,
      rows: [{ from: "a", event: "go", to: "b", effects: [({ scope }) => mustTransition(scope, { workflow: WIDGETS, id: second }, "go")] }],
    };
    const command = defineCommand({
      name: "test.chain",
      permission: "test",
      input: z.object({}),
      async run(scope) {
        await mustTransition(scope, { workflow: chained, id: first }, "go");
        return ok(null);
      },
    });
    const context: RequestContext = { tenantId: alpha.id, actor: { type: "member", id: newId() }, requestId: newId(), now: new Date(), can: () => true };
    const result = await executeCommand(command, context, {}, { idempotencyKey: newId(), database });
    expect(result).toEqual({ ok: false, errors: [expect.objectContaining({ code: "INVALID_TRANSITION" })] });
    expect(await statusOf(alpha.id, first)).toBe("a");
    expect((await historyOf(alpha.id, first)).length).toBe(1);
  });
});

describe("history", () => {
  it("lists the changes of a record, newest first, in pages", async () => {
    // The widget is a subject with history for this test only; the system reaches every widget.
    addHistorySubject(WIDGET.toUpperCase(), { permission: "history.read", reaches: async () => true });
    const id = await newWidget(alpha.id);
    await withTenant(alpha.id, (tx) => transition(scopeOf(tx, alpha.id), { workflow: WIDGETS, id }, "go"));
    await withTenant(alpha.id, (tx) => transition(scopeOf(tx, alpha.id), { workflow: WIDGETS, id }, "stop"));
    const context = (tenantId: string): GraphQLContext => ({
      requestId: "t",
      request: new Request("http://test/"),
      session: { tenantId, actor: { type: "member", id: newId() }, requestId: "t", now: new Date(), can: (permission) => permission === "history.read" },
      idempotencyKey: null,
    });
    const page = await history(null, { subject: { type: WIDGET.toUpperCase(), id }, first: 2 }, context(alpha.id));
    expect(page.nodes.map((node) => node.event)).toEqual(["stop", "go"]);
    expect(page.nodes[0].actor).toMatchObject({ type: "MEMBER", name: "Member" });
    expect(page.pageInfo.hasNextPage).toBe(true);
    const rest = await history(null, { subject: { type: WIDGET.toUpperCase(), id }, first: 2, after: page.pageInfo.endCursor }, context(alpha.id));
    expect(rest.nodes.map((node) => node.event)).toEqual([CREATED_EVENT]);
    // Another company sees nothing of it.
    expect((await history(null, { subject: { type: WIDGET.toUpperCase(), id } }, context(beta.id))).nodes).toEqual([]);
  });
});

describe("created", () => {
  // Done when 6. The tables come from the workflows; those that exist yet are checked.
  it("gives each record with a status exactly one created in its history", async () => {
    await newWidget(beta.id);
    const tables = await owner.$queryRawUnsafe<{ table_name: string }[]>(
      `select table_name from information_schema.columns where table_schema = 'public' and column_name = 'status' and table_name = any($1::text[])`,
      [...WORKFLOWS.keys(), WIDGET],
    );
    expect(tables.map((row) => row.table_name)).toContain(TENANT.machine);
    for (const { table_name: table } of tables) {
      const wrong = await owner.$queryRawUnsafe<{ id: string; count: bigint }[]>(
        `select r.id, count(s.id) as count from "${table}" r
         left join state_transition s on s.entity_type = $1 and s.entity_id = r.id and s.event = $2
         group by r.id having count(s.id) <> 1`,
        table,
        CREATED_EVENT,
      );
      expect(wrong, `${table} records without exactly one ${CREATED_EVENT}`).toEqual([]);
    }
  });
});

describe("timers", () => {
  async function provisioningCompany() {
    const id = newId();
    await asSystem((tx) =>
      tx.tenant.create({
        data: { id, slug: `t-${id.slice(-12)}`, legalName: "Timer", industry: "x", status: "provisioning", country: "US", timeZone: "UTC", currency: "USD" },
      }),
    );
    await withTenant(id, (tx) => created(scopeOf(tx, id), { workflow: TENANT, id }));
    return id;
  }

  it("sends its event when it is due, once", async () => {
    const id = await provisioningCompany();
    const fireAt = new Date(Date.now() + 1000);
    await withTenant(id, (tx) => startTimer(scopeOf(tx, id), { workflow: TENANT, id }, "provisioned", fireAt));
    await fireDueTimers(new Date(fireAt.getTime() - 1), { tenantId: id });
    expect((await asSystem((tx) => tx.tenant.findUnique({ where: { id } })))?.status).toBe("provisioning");
    await fireDueTimers(fireAt, { tenantId: id });
    await fireDueTimers(new Date(fireAt.getTime() + 60_000), { tenantId: id });
    expect((await asSystem((tx) => tx.tenant.findUnique({ where: { id } })))?.status).toBe("active");
    const rows = await withTenant(id, (tx) => tx.stateTransition.findMany({ where: { entityId: id, event: "provisioned" } }));
    expect(rows).toHaveLength(1);
  });

  // Done when 4.
  it("does nothing when it fires after the status has changed", async () => {
    const id = await provisioningCompany();
    const fireAt = new Date(Date.now() + 1000);
    await withTenant(id, async (tx) => {
      await startTimer(scopeOf(tx, id), { workflow: TENANT, id }, "provisioned", fireAt);
      await mustTransition(scopeOf(tx, id), { workflow: TENANT, id }, "provisioned");
    });
    const before = await withTenant(id, (tx) => tx.stateTransition.count({ where: { entityId: id } }));
    await fireDueTimers(fireAt, { tenantId: id });
    expect(await withTenant(id, (tx) => tx.stateTransition.count({ where: { entityId: id } }))).toBe(before);
    const timer = await withTenant(id, (tx) => tx.timer.findFirst({ where: { entityId: id } }));
    expect(timer?.doneAt).not.toBeNull();
  });
});

describe("cleaning", () => {
  // Done when 7.
  it("leaves no idempotency record in alpha and beta that ended more than 7 days ago", async () => {
    const now = new Date();
    const old = new Date(now.getTime() - EXPIRED_KEPT_MS - 60_000);
    const recent = new Date(now.getTime() - 60_000);
    for (const company of [alpha, beta]) {
      await withTenant(company.id, (tx) =>
        tx.idempotencyRecord.createMany({
          data: [old, recent].map((expiresAt) => ({ id: newId(), tenantId: company.id, key: newId(), actorId: "test", requestHash: "h", expiresAt })),
        }),
      );
    }
    await clean(now, undefined, { tenantIds: [alpha.id, beta.id] });
    for (const company of [alpha, beta]) {
      const left = await withTenant(company.id, (tx) => tx.idempotencyRecord.findMany({ select: { expiresAt: true } }));
      expect(left.filter((row) => row.expiresAt < new Date(now.getTime() - EXPIRED_KEPT_MS))).toEqual([]);
      expect(left.some((row) => row.expiresAt.getTime() === recent.getTime())).toBe(true);
    }
  });

  it("cleans the other companies and the shared tables when one company fails", async () => {
    const now = new Date();
    const old = new Date(now.getTime() - EXPIRED_KEPT_MS - 60_000);
    const record = { id: newId(), tenantId: beta.id, key: newId(), actorId: "test", requestHash: "h", expiresAt: old };
    await withTenant(beta.id, (tx) => tx.idempotencyRecord.create({ data: record }));
    // The cleaning of alpha fails, as with a lock or a timeout in its transaction.
    const original = tenancy.withTenant;
    const failing = vi.spyOn(tenancy, "withTenant").mockImplementation(((tenantId: string, run: never, options?: never) =>
      tenantId === alpha.id ? Promise.reject(new Error("lock timeout")) : original(tenantId, run, options)) as typeof tenancy.withTenant);
    try {
      await expect(clean(now, undefined, { tenantIds: [alpha.id, beta.id] })).resolves.toMatchObject({ failedCompanies: 1 });
    } finally {
      failing.mockRestore();
    }
    expect(await withTenant(beta.id, (tx) => tx.idempotencyRecord.findUnique({ where: { id: record.id } }))).toBeNull();
  });

  it("deletes a backlog larger than one batch in one run", async () => {
    const now = new Date();
    const old = new Date(now.getTime() - EXPIRED_KEPT_MS - 60_000);
    const smallBatch = 2;
    await withTenant(alpha.id, (tx) =>
      tx.idempotencyRecord.createMany({
        data: Array.from({ length: smallBatch * 2 + 1 }, () => ({ id: newId(), tenantId: alpha.id, key: newId(), actorId: "test", requestHash: "h", expiresAt: old })),
      }),
    );
    await clean(now, smallBatch, { tenantIds: [alpha.id] });
    expect(await withTenant(alpha.id, (tx) => tx.idempotencyRecord.count({ where: { expiresAt: { lt: new Date(now.getTime() - EXPIRED_KEPT_MS) } } }))).toBe(0);
  });

  it("deletes windows of rate limits a day after they start, not a week", async () => {
    const now = new Date();
    const keys = { old: `test:${newId()}`, recent: `test:${newId()}` };
    await asSystem((tx) =>
      tx.rateLimit.createMany({
        data: [
          { id: newId(), key: keys.old, windowStart: new Date(now.getTime() - RATE_LIMIT_KEPT_MS - 60_000), attempts: 1 },
          { id: newId(), key: keys.recent, windowStart: new Date(now.getTime() - 60_000), attempts: 1 },
        ],
      }),
    );
    await clean(now, undefined, { tenantIds: [alpha.id, beta.id] });
    const left = await asSystem((tx) => tx.rateLimit.findMany({ where: { key: { in: Object.values(keys) } }, select: { key: true } }));
    expect(left.map((row) => row.key)).toEqual([keys.recent]);
  });

  it("limited to some companies, leaves the old rows of every other company", async () => {
    const now = new Date();
    const old = new Date(now.getTime() - HANDLED_KEPT_MS - EXPIRED_KEPT_MS);
    const other = await createCompany(database);
    const ids = { record: newId(), event: newId(), timer: newId() };
    await withTenant(other.id, async (tx) => {
      await tx.idempotencyRecord.create({ data: { id: ids.record, tenantId: other.id, key: newId(), actorId: "test", requestHash: "h", expiresAt: old } });
      await tx.outboxEvent.create({ data: { id: ids.event, tenantId: other.id, eventType: "test.old", entityType: WIDGET, entityId: newId(), payload: {}, publishedAt: old } });
      await tx.timer.create({ data: { id: ids.timer, tenantId: other.id, entityType: WIDGET, entityId: newId(), event: "x", fireAt: old, doneAt: old } });
    });
    await clean(now, undefined, { tenantIds: [alpha.id] });
    const left = await withTenant(other.id, async (tx) => [
      await tx.idempotencyRecord.findUnique({ where: { id: ids.record } }),
      await tx.outboxEvent.findUnique({ where: { id: ids.event } }),
      await tx.timer.findUnique({ where: { id: ids.timer } }),
    ]);
    expect(left.map((row) => row?.id)).toEqual([ids.record, ids.event, ids.timer]);
  });

  it("refuses a rate limit whose window outlives the cleaning", async () => {
    await expect(asSystem((tx) => countAttempt(tx, `test:${newId()}`, RATE_LIMIT_KEPT_MS + 1, new Date()))).rejects.toThrow(/outlives/);
  });

  it("deletes handled events and finished timers after 30 days, and keeps failed events", async () => {
    const now = new Date();
    const old = new Date(now.getTime() - HANDLED_KEPT_MS - 60_000);
    const ids = { handled: newId(), failed: newId(), timer: newId() };
    await withTenant(alpha.id, async (tx) => {
      const base = { tenantId: alpha.id, eventType: "test.old", entityType: WIDGET, entityId: newId(), payload: {} };
      await tx.outboxEvent.create({ data: { ...base, id: ids.handled, publishedAt: old } });
      await tx.outboxEvent.create({ data: { ...base, id: ids.failed, failedAt: old } });
      await tx.timer.create({ data: { id: ids.timer, tenantId: alpha.id, entityType: WIDGET, entityId: newId(), event: "x", fireAt: old, doneAt: old } });
    });
    await clean(now, undefined, { tenantIds: [alpha.id, beta.id] });
    const [handled, failed, timer] = await withTenant(alpha.id, async (tx) => [
      await tx.outboxEvent.findUnique({ where: { id: ids.handled } }),
      await tx.outboxEvent.findUnique({ where: { id: ids.failed } }),
      await tx.timer.findUnique({ where: { id: ids.timer } }),
    ]);
    expect(handled).toBeNull();
    expect(failed).not.toBeNull();
    expect(timer).toBeNull();
  });
});
