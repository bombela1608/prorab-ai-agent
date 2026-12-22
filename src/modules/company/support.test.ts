import { spawnSync } from "node:child_process";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { saveCatalogItem } from "@/modules/catalog/commands";
import { saveLead } from "@/modules/crm/commands";
import { executeCommand } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import { createDatabase } from "@/platform/db";
import { isAppError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { createdWith } from "../../../test/history";
import { contextOf, createLogin, createStaffCompany, type TestLogin } from "../../../test/staff";
import { changeCompanyDetails, OPERATOR_PERMISSION } from "./support";

// MVP-I5: support changes the name, country or currency of a company on its request, with `npm run company:change`,
// as docs/operations.md describes it. The rules are those of MVP-B2.

const owner = createDatabase(inject("ownerDatabaseUrl"));

afterAll(async () => {
  await owner.$disconnect();
});

/** Runs the script as support runs it, with the login of the application. */
function companyChange(...args: string[]) {
  const run = spawnSync("npx", ["tsx", "scripts/company-change.ts", ...args], {
    env: { ...process.env, DATABASE_URL: inject("databaseUrl") },
    encoding: "utf8",
  });
  return { status: run.status, out: run.stdout, err: run.stderr };
}

const supportContext = (tenantId: string): RequestContext => ({
  tenantId,
  actor: { type: "support", id: null },
  requestId: newId(),
  now: new Date(),
  can: (permission) => permission === OPERATOR_PERMISSION,
});

let founder: TestLogin;
let company: { id: string; slug: string };

beforeEach(async () => {
  founder = await createLogin(owner, "Sam Support");
  company = await createStaffCompany(owner, founder);
});

const tenantOf = (id: string) => owner.tenant.findUniqueOrThrow({ where: { id }, select: { legalName: true, country: true, currency: true } });

describe("changing a company on request", () => {
  it("changes name, country and currency, moves Standard and the tax rate with them, and writes the audit log", async () => {
    const run = companyChange(company.slug, "--name", "Northwind Repairs Ltd", "--country", "CA", "--currency", "CAD", "--reason", "Request 42 from the owner");
    expect(run.err).toBe("");
    expect(run.status).toBe(0);
    expect(run.out).toContain("currency: USD -> CAD");

    expect(await tenantOf(company.id)).toEqual({ legalName: "Northwind Repairs Ltd", country: "CA", currency: "CAD" });
    const standard = await owner.priceList.findFirstOrThrow({ where: { tenantId: company.id, isDefault: true } });
    expect(standard.currency).toBe("CAD");
    const rates = await owner.taxRate.findMany({ where: { tenantId: company.id } });
    expect(rates.map((rate) => rate.jurisdiction)).toEqual(["CA"]);

    const entry = await owner.auditLog.findFirstOrThrow({ where: { tenantId: company.id, action: "tenant.details_changed" } });
    expect(entry.actorType).toBe("support");
    expect(entry.before).toEqual({ legalName: `Company ${company.slug}`, country: "US", currency: "USD" });
    expect(entry.after).toEqual({ legalName: "Northwind Repairs Ltd", country: "CA", currency: "CAD", reason: "Request 42 from the owner" });
  });

  it("refuses a new currency once the company has a price, and changes nothing else of the request", async () => {
    const founderContext = await contextOf(company.id, founder);
    const item = await executeCommand(
      saveCatalogItem,
      { ...founderContext, now: new Date() },
      { input: { kind: "SERVICE", name: "Boiler check", unit: "visit", durationMinutes: 60, price: { amount: BigInt(12000), currency: "USD" } } },
      { idempotencyKey: newId() },
    );
    expect(item).toMatchObject({ ok: true });

    const run = companyChange(company.slug, "--name", "Other Name", "--currency", "EUR", "--reason", "Request 43");
    expect(run.status).toBe(1);
    expect(run.err).toContain("GUARD_FAILED (currency_in_use)");
    expect(run.err).toContain('"prices":1');
    expect(await tenantOf(company.id)).toEqual({ legalName: `Company ${company.slug}`, country: "US", currency: "USD" });
    expect(await owner.auditLog.count({ where: { tenantId: company.id, action: "tenant.details_changed" } })).toBe(0);
  });

  it("refuses a new currency once a lead has a value, and moves leads without a value", async () => {
    const founderContext = await contextOf(company.id, founder);
    const source = await owner.leadSource.findFirstOrThrow({ where: { tenantId: company.id } });
    const lead = (estimatedValue: { amount: bigint; currency: string } | null) =>
      executeCommand(saveLead, { ...founderContext, now: new Date() }, { input: { sourceId: source.id, contactName: "Lee", contactPhone: "+14155550133", estimatedValue } }, { idempotencyKey: newId() });

    expect(await lead(null)).toMatchObject({ ok: true });
    const moved = await executeCommand(changeCompanyDetails, supportContext(company.id), { currency: "EUR", reason: "Request 44" }, { idempotencyKey: newId() });
    expect(moved.ok).toBe(true);
    expect((await owner.lead.findFirstOrThrow({ where: { tenantId: company.id } })).currency).toBe("EUR");

    expect((await lead({ amount: BigInt(50000), currency: "EUR" })).ok).toBe(true);
    const refused = await executeCommand(changeCompanyDetails, supportContext(company.id), { currency: "GBP", reason: "Request 45" }, { idempotencyKey: newId() });
    expect(refused).toMatchObject({ ok: false, errors: [{ code: "GUARD_FAILED", reason: "currency_in_use", details: { leadsWithValue: 1 } }] });
  });

  it("moves every empty price list of the company, not only Standard (#114)", async () => {
    const other = await owner.priceList.create({ data: { id: newId(), tenantId: company.id, name: "Wholesale", currency: "USD" } });
    const moved = await executeCommand(changeCompanyDetails, supportContext(company.id), { currency: "EUR", reason: "Request 51" }, { idempotencyKey: newId() });
    expect(moved.ok).toBe(true);
    expect((await owner.priceList.findUniqueOrThrow({ where: { id: other.id } })).currency).toBe("EUR");
  });

  it("waits for a change that saves an amount, so no amount stays in the old currency (#114)", async () => {
    const founderContext = await contextOf(company.id, founder);
    const source = await owner.leadSource.findFirstOrThrow({ where: { tenantId: company.id } });
    // Another change that saves an amount holds the company row for share; the currency change starts meanwhile.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));
    const writer = owner.$transaction(async (tx) => {
      await tx.$executeRaw`select 1 from tenant where id = ${company.id}::uuid for share`;
      locked();
      await held;
    }, { timeout: 20_000 });
    await lockTaken;
    const change = executeCommand(changeCompanyDetails, supportContext(company.id), { currency: "EUR", reason: "Request 52" }, { idempotencyKey: newId() });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const lead = executeCommand(saveLead, { ...founderContext, now: new Date() }, { input: { sourceId: source.id, contactName: "Lee", contactPhone: "+14155550134", estimatedValue: { amount: BigInt(50000), currency: "USD" } } }, { idempotencyKey: newId() });
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    await writer;
    await Promise.allSettled([change, lead]);

    // Whichever ran first, the lead and the company end in the same currency.
    const tenant = await tenantOf(company.id);
    const saved = await owner.lead.findMany({ where: { tenantId: company.id, estimatedValue: { not: null } }, select: { currency: true } });
    for (const row of saved) expect(row.currency).toBe(tenant.currency);
  });

  it("changes the country of a company that has amounts, because nothing is converted", async () => {
    const founderContext = await contextOf(company.id, founder);
    await executeCommand(
      saveCatalogItem,
      { ...founderContext, now: new Date() },
      { input: { kind: "SERVICE", name: "Visit", unit: "visit", durationMinutes: 30, price: { amount: BigInt(5000), currency: "USD" } } },
      { idempotencyKey: newId() },
    );
    const run = companyChange(company.slug, "--country", "PR", "--reason", "Request 46");
    expect(run.status).toBe(0);
    expect(await tenantOf(company.id)).toMatchObject({ country: "PR", currency: "USD" });
  });

  it("refuses a new country once an invoice is issued, so its tax stays under the country it was charged in", async () => {
    const customerId = newId();
    await owner.customer.create({ data: { id: customerId, tenantId: company.id, displayName: "Lee" } });
    const invoice = { tenantId: company.id, customerId, kind: "standalone", subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), balance: BigInt(0), currency: "USD" };
    const draftId = newId();
    await createdWith(owner, { tenantId: company.id, entityType: "invoice", id: draftId, status: "draft" }, owner.invoice.create({ data: { ...invoice, id: draftId } }));
    // A draft has no tax charged yet: it gets the rate of the new country when it is issued.
    expect((await executeCommand(changeCompanyDetails, supportContext(company.id), { country: "CA", reason: "Request 48" }, { idempotencyKey: newId() })).ok).toBe(true);

    const openId = newId();
    await createdWith(owner, { tenantId: company.id, entityType: "invoice", id: openId, status: "open" }, owner.invoice.create({ data: { ...invoice, id: openId, status: "open", number: "INV-1", issuedAt: new Date() } }));
    const refused = await executeCommand(changeCompanyDetails, supportContext(company.id), { country: "US", legalName: "Other", reason: "Request 49" }, { idempotencyKey: newId() });
    expect(refused).toMatchObject({ ok: false, errors: [{ code: "GUARD_FAILED", reason: "country_in_use", details: { issuedInvoices: 1 } }] });
    expect(await tenantOf(company.id)).toMatchObject({ country: "CA", legalName: `Company ${company.slug}` });
    expect((await owner.taxRate.findMany({ where: { tenantId: company.id } })).map((rate) => rate.jurisdiction)).toEqual(["CA"]);
  });

  it("refuses a request without a reason, an unknown code or an unknown company", async () => {
    expect(companyChange(company.slug, "--name", "New Name")).toMatchObject({ status: 1, err: expect.stringContaining("Give the reason of the change.") });
    expect(companyChange(company.slug, "--country", "XX", "--reason", "Request 47")).toMatchObject({ status: 1, err: expect.stringContaining("XX is not a country code") });
    expect(companyChange(company.slug, "--currency", "BTC", "--reason", "Request 47")).toMatchObject({ status: 1, err: expect.stringContaining("BTC is not a currency") });
    expect(companyChange("no-such-company", "--name", "X", "--reason", "Request 47")).toMatchObject({ status: 1, err: expect.stringContaining("No company has the address no-such-company.") });
    expect(await tenantOf(company.id)).toEqual({ legalName: `Company ${company.slug}`, country: "US", currency: "USD" });
  });

  it("refuses a company that is closing, being deleted or deleted", async () => {
    for (const status of ["closing", "purging", "deleted"]) {
      await owner.tenant.update({ where: { id: company.id }, data: { status } });
      const refused = await executeCommand(changeCompanyDetails, supportContext(company.id), { legalName: "Renamed", reason: "Request 50" }, { idempotencyKey: newId() });
      expect(refused, status).toMatchObject({ ok: false, errors: [{ code: "GUARD_FAILED", reason: "company_closing" }] });
    }
    expect((await tenantOf(company.id)).legalName).not.toBe("Renamed");
  });

  it("writes nothing when the values are already those of the company", async () => {
    const run = companyChange(company.slug, "--currency", "USD", "--country", "US", "--reason", "Request 48");
    expect(run.status).toBe(0);
    expect(run.out).toContain("Nothing changed");
    expect(await owner.auditLog.count({ where: { tenantId: company.id, action: "tenant.details_changed" } })).toBe(0);
  });

  it("is refused to the owner of the company, who has every permission of a company", async () => {
    const founderContext = await contextOf(company.id, founder);
    const attempt = executeCommand(changeCompanyDetails, founderContext, { legalName: "Mine Now", reason: "I want it" }, { idempotencyKey: newId() });
    await expect(attempt).rejects.toSatisfy((error) => isAppError(error) && error.code === "FORBIDDEN");
    expect((await tenantOf(company.id)).legalName).toBe(`Company ${company.slug}`);
  });
});
