import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { CREATED_EVENT, INVOICE, LEAD } from "@/platform/transitions";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";

// PILOT-F7.D19 (#529), "Done when": a new company shows 1 of 6; each step turns done when its record exists and not
// before; after Hide the card stays hidden for that person; a finished company never shows it.

const owner = createDatabase(inject("ownerDatabaseUrl"));

const READ = "{ gettingStarted { hidden steps { key done url } } }";
const HIDE = "mutation { gettingStartedHide { gettingStarted { hidden } errors { code } } }";

let founder: TestLogin;
let company: { id: string; slug: string };

const read = async (login: TestLogin = founder) => {
  const answer = await staff(company.slug, login.cookie, READ);
  if (answer.errors) throw new Error(JSON.stringify(answer.errors));
  return answer.data!.gettingStarted as { hidden: boolean; steps: { key: string; done: boolean; url: string }[] };
};
const doneKeys = async () => (await read()).steps.filter((step) => step.done).map((step) => step.key);

/** The `created` entry that the modules write with each lead and invoice: the history check runs over the whole database. */
async function giveCreated(flow: typeof LEAD, entityId: string) {
  await owner.stateTransition.create({
    data: { id: newId(), tenantId: company.id, entityType: flow.machine, entityId, event: CREATED_EVENT, toState: flow.initial, actorType: "system", eventId: newId(), occurredAt: new Date() },
  });
}

beforeAll(async () => {
  founder = await createLogin(owner, "Gina Getting");
  company = await createStaffCompany(owner, founder);
});

afterAll(async () => {
  await owner.$disconnect();
});

describe("the card Getting started", () => {
  it("shows a new company its six steps in order, with only the address of the company done", async () => {
    const card = await read();
    expect(card.steps.map((step) => step.key)).toEqual(["COMPANY", "SERVICE", "TEAM", "CUSTOMER", "CHAT", "INVOICE"]);
    expect(card.steps.filter((step) => step.done).map((step) => step.key)).toEqual(["COMPANY"]);
    expect(card.steps[1].url).toBe(`/t/${company.slug}/services`);
    expect(card.hidden).toBe(false);
  });

  it("marks each step done when its record exists, and not before", async () => {
    const tenantId = company.id;
    // A service without a price does not count.
    const serviceId = newId();
    await owner.catalogItem.create({ data: { id: serviceId, tenantId, kind: "service", name: "Leak check", unit: "visit", taxCategory: "standard" } });
    expect(await doneKeys()).not.toContain("SERVICE");
    const list = await owner.priceList.findFirstOrThrow({ where: { tenantId } });
    await owner.price.create({ data: { id: newId(), tenantId, priceListId: list.id, catalogItemId: serviceId, amount: BigInt(5000) } });
    expect(await doneKeys()).toContain("SERVICE");

    expect(await doneKeys()).not.toContain("TEAM");
    await owner.membership.create({ data: { id: newId(), tenantId, email: `invited-${newId()}@test.example`, roleId: (await owner.role.findFirstOrThrow({ where: { tenantId, key: "admin" } })).id } });
    expect(await doneKeys()).toContain("TEAM");

    expect(await doneKeys()).not.toContain("CUSTOMER");
    const source = await owner.leadSource.findFirstOrThrow({ where: { tenantId } });
    const stage = await owner.pipelineStage.findFirstOrThrow({ where: { tenantId } });
    const leadId = newId();
    await owner.lead.create({ data: { id: leadId, tenantId, sourceId: source.id, stageId: stage.id, contactName: "Lou Lead", currency: "USD" } });
    await giveCreated(LEAD, leadId);
    expect(await doneKeys()).toContain("CUSTOMER");

    // A widget that is switched off does not count.
    expect(await doneKeys()).not.toContain("CHAT");
    const widgetId = newId();
    await owner.channelAccount.create({ data: { id: widgetId, tenantId, kind: "web", name: "Site", active: false } });
    expect(await doneKeys()).not.toContain("CHAT");
    await owner.channelAccount.update({ where: { id: widgetId }, data: { active: true } });
    expect(await doneKeys()).toContain("CHAT");

    expect(await doneKeys()).not.toContain("INVOICE");
    const customerId = newId();
    await owner.customer.create({ data: { id: customerId, tenantId, kind: "person", displayName: "Ivy Invoice" } });
    const invoiceId = newId();
    await owner.invoice.create({
      data: { id: invoiceId, tenantId, number: "INV-1", customerId, kind: "standalone", status: "draft", subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), balance: BigInt(0), currency: "USD" },
    });
    await giveCreated(INVOICE, invoiceId);
    expect((await read()).steps.every((step) => step.done)).toBe(true);
  });

  it("stays hidden after Hide for the person who hid it, and only for them", async () => {
    const admin = await createLogin(owner, "Ada Admin");
    await addMember(owner, company.id, admin, "admin");
    const answer = await staff(company.slug, founder.cookie, HIDE);
    expect(answer.data!.gettingStartedHide).toEqual({ gettingStarted: { hidden: true }, errors: [] });
    expect((await read()).hidden).toBe(true);
    expect((await read(admin)).hidden).toBe(false);
    // Both hide at once: neither is lost.
    await Promise.all([staff(company.slug, founder.cookie, HIDE), staff(company.slug, admin.cookie, HIDE)]);
    expect((await read()).hidden).toBe(true);
    expect((await read(admin)).hidden).toBe(true);
    // The list is no setting a person can see or set.
    const settings = await staff(company.slug, founder.cookie, "{ settings { key } }");
    expect((settings.data!.settings as { key: string }[]).map((setting) => setting.key)).not.toContain("dashboard.gettingStarted.hiddenFor");
  });

  it("is refused to a member without tenant.manage", async () => {
    const operations = await createLogin(owner, "Oli Operations");
    await addMember(owner, company.id, operations, "operations");
    for (const query of [READ, HIDE]) {
      const answer = await staff(company.slug, operations.cookie, query);
      expect(answer.errors?.[0]?.extensions?.code).toBe("FORBIDDEN");
    }
  });
});
