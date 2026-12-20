import { spawnSync } from "node:child_process";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { saveCatalogItem } from "@/modules/catalog/commands";
import { saveLead } from "@/modules/crm/commands";
import { executeCommand, type Command } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import { createDatabase } from "@/platform/db";
import { isAppError } from "@/platform/errors";
import { fileStore } from "@/platform/files";
import { newId } from "@/platform/ids";
import { asPurge } from "@/platform/tenancy";
import { staffContextOf } from "@/modules/team";
import { contextOf, createLogin, createStaffCompany } from "../../../test/staff";
import { CLOSING_ACTIONS, companyTablesInDeletionOrder, KEPT, LegalHoldError, NotPurgingError, purgeCompany, purgeFromOf, rowsLeftToPurge } from "./purge";
import { cancelCompanyClosure, closeCompany, completeCompanyPurge, OPERATOR_PERMISSION, startCompanyPurge } from "./support";

process.env.FILES_ADAPTER = "fake";

// MVP-I5: support deletes a company on request. The company is `closing` for 30 days, then the purge job deletes its
// rows, files and invitation links with the login of app_purge, and the company becomes `deleted`.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const purgeLogin = createDatabase(inject("purgeDatabaseUrl"));
const DAY_MS = 24 * 60 * 60 * 1000;

afterAll(async () => {
  await owner.$disconnect();
  await purgeLogin.$disconnect();
});

type Company = { id: string; slug: string };

const support = (company: Company, now: Date): RequestContext => ({
  tenantId: company.id,
  actor: { type: "support", id: null },
  requestId: newId(),
  now,
  can: (permission) => permission === OPERATOR_PERMISSION,
});

const asSupport = <Value>(command: Command<{ reason: string }, Value>, company: Company, now = new Date()) =>
  executeCommand(command, support(company, now), { reason: "Owner asked by email on 2026-12-18" }, { idempotencyKey: newId() });

const statusOf = async (company: Company) => owner.tenant.findUniqueOrThrow({ where: { id: company.id }, select: { status: true, legalName: true, closingAt: true, slug: true } });

/** A company with a service and its price, a lead, a file, an invoice PDF and an invitation link. */
async function companyWithData(name: string) {
  const founder = await createLogin(owner, name);
  const company = await createStaffCompany(owner, founder);
  const context = await contextOf(company.id, founder);
  const item = await executeCommand(
    saveCatalogItem,
    { ...context, now: new Date() },
    { input: { kind: "SERVICE", name: "Boiler check", unit: "visit", durationMinutes: 60, price: { amount: BigInt(12000), currency: "USD" } } },
    { idempotencyKey: newId() },
  );
  expect(item).toMatchObject({ ok: true });
  const source = await owner.leadSource.findFirstOrThrow({ where: { tenantId: company.id } });
  const lead = await executeCommand(saveLead, { ...context, now: new Date() }, { input: { sourceId: source.id, contactName: "Lee", contactPhone: "+14155550133" } }, { idempotencyKey: newId() });
  expect(lead).toMatchObject({ ok: true });
  const content = new TextEncoder().encode(name);
  const files = [`${company.id}/files/${newId()}`, `${company.id}/invoices/${newId()}.pdf`];
  for (const key of files) await fileStore().write({ key, content, contentType: "application/pdf" });
  await owner.authToken.create({
    data: { id: newId(), tokenHash: newId(), purpose: "invitation", subjectType: "membership", subjectId: newId(), tenantId: company.id, expiresAt: new Date(Date.now() + DAY_MS) },
  });
  // A session of a member in this company: its device and address are personal data of the company.
  await owner.userSession.create({
    data: { id: newId(), tokenHash: newId(), subjectType: "app_user", subjectId: founder.userId, tenantId: company.id, deviceName: "Phone", ip: "198.51.100.9", lastSeenAt: new Date(), expiresAt: new Date(Date.now() + DAY_MS) },
  });
  return { company, founder, files };
}

/** Rows of the company in each company table, read past row-level security. */
async function rowsOf(company: Company): Promise<Record<string, number>> {
  const tables = await owner.$transaction((tx) => companyTablesInDeletionOrder(tx));
  const counts: Record<string, number> = {};
  for (const table of tables) {
    const [{ count }] = await owner.$queryRawUnsafe<{ count: bigint }[]>(`select count(*) as count from "${table}" where tenant_id = $1::uuid`, company.id);
    counts[table] = Number(count);
  }
  return counts;
}

let deleting: Awaited<ReturnType<typeof companyWithData>>;
let staying: Awaited<ReturnType<typeof companyWithData>>;

beforeEach(async () => {
  deleting = await companyWithData("Dana Delete");
  staying = await companyWithData("Sam Stay");
});

describe("deleting a company on request", () => {
  it("may delete from 30 days after the closing started, one rule for the guard and company:close", () => {
    expect(purgeFromOf(new Date("2026-12-01T10:00:00.000Z")).toISOString()).toBe("2026-12-31T10:00:00.000Z");
  });

  it("waits 30 days in closing, then deletes every row, file and link of the company and nothing of another", async () => {
    const { company } = deleting;
    const otherBefore = await rowsOf(staying.company);
    const closedAt = new Date();

    expect(await asSupport(closeCompany, company, closedAt)).toMatchObject({ ok: true, value: { status: "closing" } });
    expect(await asSupport(startCompanyPurge, company, new Date(closedAt.getTime() + 29 * DAY_MS))).toMatchObject({
      ok: false,
      errors: [{ code: "GUARD_FAILED", reason: "window_open" }],
    });
    await expect(purgeCompany(company.id, { purgeDatabase: purgeLogin })).rejects.toBeInstanceOf(NotPurgingError);

    const later = new Date(closedAt.getTime() + 31 * DAY_MS);
    expect(await asSupport(startCompanyPurge, company, later)).toMatchObject({ ok: true, value: { status: "purging" } });
    expect(await asSupport(completeCompanyPurge, company, later)).toMatchObject({ ok: false, errors: [{ code: "GUARD_FAILED", reason: "purge_incomplete" }] });

    const report = await purgeCompany(company.id, { purgeDatabase: purgeLogin });
    expect(report.files).toBe(2);
    expect(report.links).toBe(1);
    expect(report.sessions).toBe(1);
    expect(report.rows).toMatchObject({ price: 1, lead: 1, membership: 1, role: 6 });

    expect(await asSupport(completeCompanyPurge, company, later)).toMatchObject({ ok: true, value: { status: "deleted" } });
    expect(await statusOf(company)).toMatchObject({ status: "deleted", legalName: "", slug: company.slug });

    // Only the history of the company itself is left: no table has another row of it.
    const left = await rowsOf(company);
    expect(Object.entries(left).filter(([table, count]) => count > 0 && !["state_transition", "audit_log", "outbox_event", "idempotency_record"].includes(table))).toEqual([]);
    const history = await owner.stateTransition.findMany({ where: { tenantId: company.id }, select: { entityType: true, event: true } });
    expect(new Set(history.map((row) => row.entityType))).toEqual(new Set(["tenant"]));
    expect(history.map((row) => row.event)).toEqual(expect.arrayContaining(["closure_requested", "window_elapsed", "purge_completed"]));
    const audit = await owner.auditLog.findMany({ where: { tenantId: company.id }, select: { action: true, actorType: true } });
    expect(audit.map((entry) => entry.action).sort()).toEqual([CLOSING_ACTIONS.closureRequested, CLOSING_ACTIONS.purgeCompleted, CLOSING_ACTIONS.purgeStarted].sort());
    expect(audit.every((entry) => entry.actorType === "support")).toBe(true);
    expect(await owner.authToken.count({ where: { tenantId: company.id } })).toBe(0);
    expect(await owner.userSession.count({ where: { tenantId: company.id } })).toBe(0);
    for (const key of deleting.files) await expect(fileStore().read(key)).rejects.toThrow();

    // The other company is as before.
    expect(await rowsOf(staying.company)).toEqual(otherBefore);
    for (const key of staying.files) expect((await fileStore().read(key)).length).toBeGreaterThan(0);
    expect(await owner.authToken.count({ where: { tenantId: staying.company.id } })).toBe(1);
    expect(await owner.userSession.count({ where: { tenantId: staying.company.id } })).toBe(1);
  });

  it("is not finished while a file of the company is left, such as one uploaded with an older link (#114)", async () => {
    const { company } = deleting;
    const closedAt = new Date();
    const later = new Date(closedAt.getTime() + 31 * DAY_MS);
    expect(await asSupport(closeCompany, company, closedAt)).toMatchObject({ ok: true });
    expect(await asSupport(startCompanyPurge, company, later)).toMatchObject({ ok: true });
    await purgeCompany(company.id, { purgeDatabase: purgeLogin });
    await fileStore().write({ key: `${company.id}/files/${newId()}`, content: new TextEncoder().encode("late"), contentType: "image/jpeg" });

    expect(await asSupport(completeCompanyPurge, company, later)).toMatchObject({
      ok: false,
      errors: [{ code: "GUARD_FAILED", reason: "purge_incomplete", details: { files: true } }],
    });
    await purgeCompany(company.id, { purgeDatabase: purgeLogin });
    expect(await asSupport(completeCompanyPurge, company, later)).toMatchObject({ ok: true, value: { status: "deleted" } });
  });

  it("leaves its members only reading while closing, and nothing once the purge starts (#114)", async () => {
    const { company, founder } = deleting;
    const session = { id: newId(), userId: founder.userId };
    const closedAt = new Date();
    expect(await asSupport(closeCompany, company, closedAt)).toMatchObject({ ok: true });

    const closing = await staffContextOf(company.slug, session, newId());
    expect(closing?.can("customer.read")).toBe(true);
    expect(closing?.can("customer.manage")).toBe(false);
    expect(closing?.can("file.manage")).toBe(false);
    expect(closing?.can("member.invite")).toBe(false);

    expect(await asSupport(startCompanyPurge, company, new Date(closedAt.getTime() + 31 * DAY_MS))).toMatchObject({ ok: true });
    expect(await staffContextOf(company.slug, session, newId())).toBeNull();
    // The other company is open as before.
    expect((await staffContextOf(staying.company.slug, { id: newId(), userId: staying.founder.userId }, newId()))?.can("customer.manage")).toBe(true);
  });

  it("is undone within the 30 days, and nothing is deleted", async () => {
    const { company } = deleting;
    const before = await rowsOf(company);
    expect(await asSupport(closeCompany, company)).toMatchObject({ ok: true });
    expect(await asSupport(cancelCompanyClosure, company)).toMatchObject({ ok: true, value: { status: "active", closingAt: null } });
    expect(await statusOf(company)).toMatchObject({ status: "active", closingAt: null, legalName: `Company ${company.slug}` });
    const after = await rowsOf(company);
    // The closing and its cancel add history, audit entries, events and stored answers. Nothing else changes.
    for (const table of ["state_transition", "audit_log", "outbox_event", "idempotency_record"]) {
      delete before[table];
      delete after[table];
    }
    expect(after).toEqual(before);
  });

  it("is refused to the owner of the company, who has every permission of a company", async () => {
    const context = await contextOf(deleting.company.id, deleting.founder);
    await expect(executeCommand(closeCompany, context, { reason: "I want to leave" }, { idempotencyKey: newId() })).rejects.toSatisfy(
      (error) => isAppError(error) && error.code === "FORBIDDEN",
    );
    expect((await statusOf(deleting.company)).status).toBe("active");
  });
});

describe("the purge login", () => {
  it("deletes nothing of a company that is not in purging, also with a wrong query", async () => {
    const active = staying.company;
    const before = await rowsOf(active);
    // Without a condition, in the company itself, while it is active.
    expect(await asPurge(active.id, purgeLogin, (tx) => tx.$executeRaw`delete from lead`)).toBe(0);
    // Inside a company in purging, aimed at the other company.
    await asSupport(closeCompany, deleting.company);
    await owner.tenant.update({ where: { id: deleting.company.id }, data: { status: "purging" } });
    expect(await asPurge(deleting.company.id, purgeLogin, (tx) => tx.$executeRaw`delete from lead where tenant_id = ${active.id}::uuid`)).toBe(0);
    expect(await rowsOf(active)).toEqual(before);
  });

  it("deletes nothing of a company under a legal hold, also when the hold came after it entered purging", async () => {
    const held = await companyWithData("Hold Company");
    await owner.tenant.update({ where: { id: held.company.id }, data: { status: "purging", legalHold: true } });
    const before = await rowsOf(held.company);
    await expect(purgeCompany(held.company.id, { purgeDatabase: purgeLogin })).rejects.toBeInstanceOf(LegalHoldError);
    expect(await rowsOf(held.company)).toEqual(before);
    for (const key of held.files) expect((await fileStore().read(key)).length).toBeGreaterThan(0);
  });

  it("reads no content of a company, also while it is in purging", async () => {
    await asSupport(closeCompany, deleting.company);
    await owner.tenant.update({ where: { id: deleting.company.id }, data: { status: "purging" } });
    await expect(asPurge(deleting.company.id, purgeLogin, (tx) => tx.$queryRaw`select contact_name from lead`)).rejects.toThrow(/permission denied/);
    await expect(asPurge(deleting.company.id, purgeLogin, (tx) => tx.$queryRaw`select legal_name from tenant`)).rejects.toThrow(/permission denied/);
  });

  it("is not the login of the application, which cannot delete history or the row of a company", async () => {
    await expect(owner.$transaction((tx) => rowsLeftToPurge(tx, deleting.company.id))).resolves.not.toEqual({});
    const app = createDatabase(inject("databaseUrl"));
    try {
      await expect(asPurge(deleting.company.id, app, (tx) => tx.$executeRaw`select 1`)).rejects.toThrow(/permission denied|must be member/);
    } finally {
      await app.$disconnect();
    }
  });
});

describe("the rules the purge relies on", () => {
  it("may read exactly the columns that tell the kept history from the rest", async () => {
    // KEPT in purge.ts and the grants of app_purge in the migrations name the same columns; this keeps them together.
    const granted = await owner.$queryRaw<{ table: string; column: string }[]>`
      select c.relname as table, a.attname as column
      from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      cross join lateral aclexplode(a.attacl) acl
      where n.nspname = 'public' and acl.grantee = 'app_purge'::regrole and acl.privilege_type = 'SELECT'
        and a.attname <> 'tenant_id' and c.relname <> 'tenant'
      order by 1, 2`;
    const kept = Object.entries(KEPT).map(([table, { column }]) => ({ table, column }));
    expect(granted).toEqual(kept.sort((a, b) => a.table.localeCompare(b.table)));
  });

  it("deletes a table that references itself in one statement, so no such key may refuse it before the statement ends", async () => {
    // A key of NO ACTION, CASCADE or SET NULL is checked at the end of the statement; RESTRICT is checked per row and
    // would refuse to delete a parent row before its child. Such a key needs a delete in two steps in purge.ts.
    const restricting = await owner.$queryRaw<{ name: string }[]>`
      select con.conname as name from pg_constraint con join pg_namespace n on n.oid = con.connamespace
      where con.contype = 'f' and n.nspname = 'public' and con.conrelid = con.confrelid and con.confdeltype = 'r'`;
    expect(restricting).toEqual([]);
  });
});

describe("the support scripts", () => {
  const script = (name: string, ...args: string[]) => scriptWith({}, name, ...args);
  const scriptWith = (env: Record<string, string>, name: string, ...args: string[]) => {
    const run = spawnSync("npx", ["tsx", `scripts/${name}.ts`, ...args], {
      env: { ...process.env, DATABASE_URL: inject("databaseUrl"), PURGE_DATABASE_URL: inject("purgeDatabaseUrl"), FILES_ADAPTER: "fake", ...env },
      encoding: "utf8",
    });
    return { status: run.status, out: run.stdout, err: run.stderr };
  };

  it("close a company, refuse the purge for 30 days, then delete it", async () => {
    const { company } = deleting;
    const closed = script("company-close", company.slug, "--reason", "Owner asked by email on 2026-12-18");
    expect(closed).toMatchObject({ status: 0, out: expect.stringContaining(`${company.slug} is closing. Run company:purge from`) });

    const early = script("company-purge", company.slug, "--reason", "30 days passed");
    expect(early).toMatchObject({ status: 1, err: expect.stringContaining("GUARD_FAILED (window_open)") });
    // company:close names the date that the guard of the purge uses.
    const promised = /Run company:purge from (\S+) on\./.exec(closed.out)?.[1];
    expect(early.err).toContain(`"purgeFrom":"${promised}"`);
    expect((await statusOf(company)).status).toBe("closing");

    // The 30 days pass: the test moves the start of the closing back.
    await owner.tenant.update({ where: { id: company.id }, data: { closingAt: new Date(Date.now() - 31 * DAY_MS) } });
    const purged = script("company-purge", company.slug, "--reason", "30 days passed");
    expect(purged.err).toBe("");
    expect(purged).toMatchObject({ status: 0, out: expect.stringContaining(`${company.slug} is deleted.`) });
    expect(purged.out).toMatch(/Deleted: \d+ rows in \d+ tables, 0 files, 1 invitation links, \d+ sessions\./);
    expect(await statusOf(company)).toMatchObject({ status: "deleted", legalName: "" });
    expect(script("company-purge", company.slug, "--reason", "again")).toMatchObject({ status: 0, out: expect.stringContaining("already deleted") });
  });

  it("change nothing when the purge cannot run, and delete nothing without a reason", async () => {
    const { company } = deleting;
    expect(script("company-close", company.slug, "--reason", "Owner asked")).toMatchObject({ status: 0 });
    await owner.tenant.update({ where: { id: company.id }, data: { closingAt: new Date(Date.now() - 31 * DAY_MS) } });
    // Without the purge login the company would enter purging, which cannot be undone, and stay there.
    const noLogin = scriptWith({ PURGE_DATABASE_URL: "" }, "company-purge", company.slug, "--reason", "30 days passed");
    expect(noLogin).toMatchObject({ status: 1, err: expect.stringContaining("purge login") });
    expect((await statusOf(company)).status).toBe("closing");

    // A run that stopped left the company in purging; running it again without a reason deletes nothing.
    await owner.tenant.update({ where: { id: company.id }, data: { status: "purging" } });
    expect(script("company-purge", company.slug)).toMatchObject({ status: 1, err: expect.stringContaining("Give the reason") });
    await expect(owner.$transaction((tx) => rowsLeftToPurge(tx, company.id))).resolves.not.toEqual({});
  });

  it("cancel a closing, and refuse a reason that is missing", async () => {
    const { company } = deleting;
    expect(script("company-close", company.slug)).toMatchObject({ status: 1, err: expect.stringContaining("Give the reason") });
    expect(script("company-close", company.slug, "--reason", "Asked")).toMatchObject({ status: 0 });
    expect(script("company-close", company.slug, "--cancel", "--reason", "Owner changed their mind")).toMatchObject({
      status: 0,
      out: expect.stringContaining("is active again"),
    });
    expect((await statusOf(company)).status).toBe("active");
  });
});
