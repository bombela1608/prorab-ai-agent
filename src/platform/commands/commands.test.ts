import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { z } from "zod";
import type { RequestContext } from "@/platform/context";
import { createDatabase } from "@/platform/db";
import { isAppError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { createCompany } from "../../../test/companies";
import { defineCommand, executeCommand, IDEMPOTENCY_KEY_HOURS, ok, refused } from "./index";

const database = createDatabase(inject("databaseUrl"));
// The owner counts rows past row-level security.
const owner = createDatabase(inject("ownerDatabaseUrl"));

let companyIds: string[] = [];

beforeAll(async () => {
  companyIds = await Promise.all(Array.from({ length: 16 }, async () => (await createCompany(database)).id));
});

afterAll(async () => {
  await database.$disconnect();
  await owner.$disconnect();
});

// A sample command. Its only change is the stored answer, the one table that MVP-B1 has.
let runs = 0;
const rename = defineCommand({
  name: "sample.rename",
  permission: "sample.manage",
  input: z.object({ name: z.string().min(1).max(200) }),
  async run(scope, input) {
    runs += 1;
    if (input.name === "taken") {
      // A change before the refusal, which must be rolled back.
      await scope.tx.idempotencyRecord.create({
        data: { id: newId(), tenantId: scope.tenantId, key: newId(), actorId: "x", requestHash: "x", expiresAt: scope.now },
      });
      return refused({ code: "CONFLICT", reason: "taken", message: "The name is taken." });
    }
    // Keeps the transaction open a moment, so that a second request with the same key arrives while it runs.
    await scope.tx.$executeRaw`select pg_sleep(0.2)`;
    return ok({ name: input.name, at: scope.now });
  },
});

let nextCompany = 0;

// Each test works in a company of its own, so row counts are not shared.
function context(overrides: Partial<RequestContext> = {}): RequestContext {
  return {
    tenantId: companyIds[nextCompany++],
    actor: { type: "member", id: newId() },
    requestId: newId(),
    now: new Date(),
    can: (permission) => permission === "sample.manage",
    ...overrides,
  };
}

const rows = (tenantId: string) => owner.idempotencyRecord.count({ where: { tenantId } });

beforeEach(() => {
  runs = 0;
});

describe("executeCommand", () => {
  it("runs a command sent twice with one key once, writes one row and returns the first answer twice", async () => {
    const ctx = context();
    const key = newId();
    const first = await executeCommand(rename, ctx, { name: "North" }, { idempotencyKey: key, database });
    const second = await executeCommand(rename, { ...ctx, requestId: newId() }, { name: "North" }, { idempotencyKey: key, database });
    expect(first).toEqual({ ok: true, value: { name: "North", at: ctx.now.toISOString() } });
    expect(second).toEqual(first);
    expect(runs).toBe(1);
    expect(await rows(ctx.tenantId)).toBe(1);
  });

  // #137: JSON.stringify throws on a bigint, so a command that answered money in cents would fail after its change.
  it("stores an answer with a bigint as its digits, the same for the first answer and a repeat", async () => {
    const total = defineCommand({
      name: "sample.total",
      permission: "sample.manage",
      input: z.object({}),
      async run() {
        return ok({ cents: BigInt("9007199254740993") });
      },
    });
    const ctx = context();
    const key = newId();
    const first = await executeCommand(total, ctx, {}, { idempotencyKey: key, database });
    const second = await executeCommand(total, { ...ctx, requestId: newId() }, {}, { idempotencyKey: key, database });
    expect(first).toEqual({ ok: true, value: { cents: "9007199254740993" } });
    expect(second).toEqual(first);
  });

  it("lets the second of two requests at the same time wait and return the answer of the first", async () => {
    const ctx = context();
    const key = newId();
    const [a, b] = await Promise.all([
      executeCommand(rename, ctx, { name: "South" }, { idempotencyKey: key, database }),
      executeCommand(rename, ctx, { name: "South" }, { idempotencyKey: key, database }),
    ]);
    expect(b).toEqual(a);
    expect(runs).toBe(1);
    expect(await rows(ctx.tenantId)).toBe(1);
  });

  it("returns CONFLICT with key_reused for the same key with another input", async () => {
    const ctx = context();
    const key = newId();
    await executeCommand(rename, ctx, { name: "East" }, { idempotencyKey: key, database });
    const other = await executeCommand(rename, ctx, { name: "West" }, { idempotencyKey: key, database });
    expect(other).toEqual({ ok: false, errors: [expect.objectContaining({ code: "CONFLICT", reason: "key_reused" })] });
  });

  it("returns CONFLICT with key_reused for the same key with another time", async () => {
    // The DateTime scalar gives a Date, which has no own fields: the hash must still see the time.
    const move = defineCommand({ name: "sample.move", permission: "sample.manage", input: z.object({ at: z.date() }), run: async (_scope, input) => ok({ at: input.at }) });
    const ctx = context();
    const key = newId();
    await executeCommand(move, ctx, { at: new Date("2026-03-02T10:00:00Z") }, { idempotencyKey: key, database });
    const other = await executeCommand(move, ctx, { at: new Date("2026-03-02T14:00:00Z") }, { idempotencyKey: key, database });
    expect(other).toEqual({ ok: false, errors: [expect.objectContaining({ code: "CONFLICT", reason: "key_reused" })] });
  });

  it("accepts a form with the same key after it was refused with VALIDATION and corrected", async () => {
    const ctx = context();
    const key = newId();
    const refusedForm = await executeCommand(rename, ctx, { name: "" }, { idempotencyKey: key, database });
    expect(refusedForm).toEqual({
      ok: false,
      errors: [expect.objectContaining({ code: "VALIDATION", reason: "invalid", field: ["name"] })],
    });
    expect(await rows(ctx.tenantId)).toBe(0);
    const corrected = await executeCommand(rename, ctx, { name: "Central" }, { idempotencyKey: key, database });
    expect(corrected.ok).toBe(true);
    expect(await rows(ctx.tenantId)).toBe(1);
  });

  it("names a missing field with the reason required", async () => {
    const result = await executeCommand(rename, context(), {}, { idempotencyKey: newId(), database });
    expect(result).toEqual({ ok: false, errors: [expect.objectContaining({ code: "VALIDATION", reason: "required", field: ["name"] })] });
  });

  it("saves nothing when the command refuses, so the key can be used again", async () => {
    const ctx = context();
    const key = newId();
    const first = await executeCommand(rename, ctx, { name: "taken" }, { idempotencyKey: key, database });
    expect(first).toEqual({ ok: false, errors: [expect.objectContaining({ code: "CONFLICT", reason: "taken" })] });
    expect(await rows(ctx.tenantId)).toBe(0);
    expect((await executeCommand(rename, ctx, { name: "Harbor" }, { idempotencyKey: key, database })).ok).toBe(true);
  });

  it("saves nothing when the command fails", async () => {
    const ctx = context();
    const failing = defineCommand({
      ...rename,
      name: "sample.fail",
      async run(scope) {
        await scope.tx.idempotencyRecord.create({
          data: { id: newId(), tenantId: ctx.tenantId, key: newId(), actorId: "x", requestHash: "x", expiresAt: new Date() },
        });
        throw new Error("defect");
      },
    });
    await expect(executeCommand(failing, ctx, { name: "A" }, { idempotencyKey: newId(), database })).rejects.toThrow("defect");
    expect(await rows(ctx.tenantId)).toBe(0);
  });

  it("runs a command once more when PostgreSQL ends it as a deadlock, so both of two crossing commands succeed", async () => {
    const ctx = context();
    let attempts = 0;
    // Locks two rows in the given order, with a pause between, as a hold of an order and the start of its visit do.
    const cross = defineCommand({
      name: "sample.cross",
      permission: "sample.manage",
      input: z.object({ first: z.number().int(), second: z.number().int() }),
      async run(scope, input) {
        attempts += 1;
        await scope.tx.$executeRaw`select pg_advisory_xact_lock(${input.first}::bigint)`;
        await scope.tx.$executeRaw`select pg_sleep(0.3)`;
        await scope.tx.$executeRaw`select pg_advisory_xact_lock(${input.second}::bigint)`;
        return ok({ first: input.first });
      },
    });
    const [a, b] = [7_301_001, 7_301_002];
    const results = await Promise.all([
      executeCommand(cross, ctx, { first: a, second: b }, { idempotencyKey: newId(), database }),
      executeCommand(cross, ctx, { first: b, second: a }, { idempotencyKey: newId(), database }),
    ]);
    expect(results).toEqual([{ ok: true, value: { first: a } }, { ok: true, value: { first: b } }]);
    expect(attempts).toBe(3);
    expect(await rows(ctx.tenantId)).toBe(2);
  });

  it("checks the permission before the input", async () => {
    const error = await executeCommand(rename, context({ can: () => false }), {}, { idempotencyKey: newId(), database }).catch((e) => e);
    expect(isAppError(error, "FORBIDDEN")).toBe(true);
  });

  it("refuses a change without an Idempotency-Key", async () => {
    const error = await executeCommand(rename, context(), { name: "A" }, { idempotencyKey: null, database }).catch((e) => e);
    expect(isAppError(error, "VALIDATION")).toBe(true);
  });

  it("runs the command again when the stored answer is older than 24 hours", async () => {
    const ctx = context();
    const key = newId();
    await executeCommand(rename, ctx, { name: "Old" }, { idempotencyKey: key, database });
    const later = new Date(ctx.now.getTime() + IDEMPOTENCY_KEY_HOURS * 60 * 60 * 1000 + 1);
    await executeCommand(rename, { ...ctx, now: later }, { name: "Old" }, { idempotencyKey: key, database });
    expect(runs).toBe(2);
    expect(await rows(ctx.tenantId)).toBe(1);
  });
});
