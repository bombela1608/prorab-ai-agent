import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
// The staff endpoint first: it loads the modules in the order of the app, which their links to each other need.
import "@/platform/graphql/endpoints";
import { registerHandlers } from "@/handlers";
import { readSettings } from "@/modules/company/queries";
import { staffAccess } from "@/modules/team/access";
import { createDatabase } from "@/platform/db";
import { emailSender } from "@/platform/email";
import type { FakeEmailSender } from "@/platform/email/fake";
import { embedder } from "@/platform/embeddings";
import type { FakeEmbedder } from "@/platform/embeddings/fake";
import { eventBus } from "@/platform/events";
import { newId } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import { buildDemoCompany, DEMO_COMPANY, DEMO_LEFT_OUT, DEMO_LOGINS, DEMO_RECORDS, demoRecordIds } from "./index";

// PILOT-B11, slice B11.2 (#582): a copy of the demo company, built through the commands and event handlers of a real
// company. The adapters of the process are the fakes in memory, so a call that the demo makes through them is seen.
process.env.FILES_ADAPTER = "fake";
process.env.EMAIL_ADAPTER = "fake";
process.env.EVENTS_ADAPTER = "fake";
process.env.EMBEDDINGS_ADAPTER = "fake";

const owner = createDatabase(inject("ownerDatabaseUrl"));
let copy: { id: string; slug: string };

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  registerHandlers(eventBus());
  copy = await buildDemoCompany({ slug: `demo-test-${newId().slice(-12)}`, bus: eventBus() });
}, 300_000);

const count = (table: string) => owner.$queryRawUnsafe<{ n: number }[]>(`select count(*)::int as n from ${table} where tenant_id = $1::uuid`, copy.id).then((rows) => rows[0].n);

/** The statuses of each workflow in the table of pilot transitions, and Appointment of the MVP table, by machine. */
function documentedStatuses(): Map<string, string[]> {
  const markdown = readFileSync("docs/state-machines.md", "utf8");
  // The first table after the heading: its lines from "| Workflow" to the first line that is not part of a table.
  const tableOf = (heading: string) => {
    const lines = markdown.split(heading)[1].split("\n");
    const first = lines.findIndex((line) => line.startsWith("| Workflow"));
    const end = lines.findIndex((line, index) => index > first && !line.startsWith("|"));
    return lines.slice(first + 2, end);
  };
  const machineOf = (name: string) => (name === "Order" ? "sales_order" : name.toLowerCase().replaceAll(" ", "_"));
  const rowsOf = (lines: string[]) => lines.map((line) => line.split("|").map((cell) => cell.trim())).map((cells) => [machineOf(cells[1]), [...cells[2].matchAll(/`([a-z_]+)`/g)].map((match) => match[1])] as const);
  const result = new Map(rowsOf(tableOf("### Pilot transitions")));
  const appointment = rowsOf(tableOf("### MVP transitions")).find(([machine]) => machine === "appointment")!;
  result.set(appointment[0], appointment[1]);
  return result;
}

describe("a copy of the demo company", () => {
  it("is a demo company of Los Angeles with the size of B11", async () => {
    const tenant = await owner.tenant.findUniqueOrThrow({ where: { id: copy.id } });
    expect(tenant).toMatchObject({ isDemo: true, legalName: DEMO_COMPANY.legalName, timeZone: "America/Los_Angeles", status: "active" });
    const sizes = {
      locations: await count("location"),
      employees: await count("employee"),
      customers: await count("customer"),
      leads: await count("lead"),
      orders: await count("sales_order"),
      invoices: await count("invoice"),
      conversations: await count("conversation"),
      documents: await count("knowledge_document"),
    };
    expect(sizes).toEqual({ locations: 1, employees: 6, customers: 40, leads: 15, orders: 30, invoices: 25, conversations: 8, documents: 3 });
  });

  it("has 8 weeks of visits, and visits today", async () => {
    const visits = await owner.appointment.findMany({ where: { tenantId: copy.id }, select: { startsAt: true } });
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const first = Math.min(...visits.map((visit) => visit.startsAt.getTime()));
    const last = Math.max(...visits.map((visit) => visit.startsAt.getTime()));
    expect((now - first) / day).toBeGreaterThan(5 * 7);
    expect((last - now) / day).toBeGreaterThan(6);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: DEMO_COMPANY.timeZone }).format(new Date());
    const todays = visits.filter((visit) => new Intl.DateTimeFormat("en-CA", { timeZone: DEMO_COMPANY.timeZone }).format(visit.startsAt) === today);
    expect(todays.length).toBeGreaterThanOrEqual(2);
  });

  it("uses only invented emails and phones of 555-0100 to 555-0199", async () => {
    const contacts = await owner.customerContact.findMany({ where: { tenantId: copy.id }, select: { kind: true, valueNormalized: true } });
    const leads = await owner.lead.findMany({ where: { tenantId: copy.id }, select: { contactEmail: true, contactPhone: true } });
    const emails = [...contacts.filter((contact) => contact.kind === "email").map((contact) => contact.valueNormalized), ...leads.flatMap((lead) => (lead.contactEmail ? [lead.contactEmail] : []))];
    const phones = [...contacts.filter((contact) => contact.kind === "phone").map((contact) => contact.valueNormalized), ...leads.flatMap((lead) => (lead.contactPhone ? [lead.contactPhone] : []))];
    expect(emails.filter((email) => !email.endsWith("@example.com"))).toEqual([]);
    expect(phones.filter((phone) => !/^\+1\d{3}55501\d\d$/.test(phone))).toEqual([]);
  });

  it("has each status of each workflow on main, except the named statuses of later stories (Done when 1)", async () => {
    const reached = await owner.$queryRaw<{ entity_type: string; to_state: string }[]>`select distinct entity_type, to_state from state_transition where tenant_id = ${copy.id}::uuid`;
    const excepted = new Set(Object.entries(DEMO_LEFT_OUT).flatMap(([key, entry]) => entry.statuses.map((status) => `${key.split(":")[0]}.${status}`)));
    const missing: string[] = [];
    for (const [machine, statuses] of documentedStatuses()) {
      for (const status of statuses) {
        const name = `${machine}.${status}`;
        if (!excepted.has(name) && !reached.some((row) => row.entity_type === machine && row.to_state === status)) missing.push(name);
      }
    }
    expect(missing).toEqual([]);
  });

  it("has a quote that waits for approval, tasks and notifications", async () => {
    expect(await owner.quote.count({ where: { tenantId: copy.id, status: "pending_approval" } })).toBeGreaterThan(0);
    expect(await count("task")).toBeGreaterThanOrEqual(3);
    expect(await count("notification")).toBeGreaterThan(0);
  });

  it("has the records of the tour", async () => {
    const ids = await withTenant(copy.id, (tx) => demoRecordIds(tx));
    const order = await owner.salesOrder.findUniqueOrThrow({ where: { id: ids.order }, include: { customer: true } });
    expect([order.number, order.customer.displayName, order.status]).toEqual([DEMO_RECORDS.order.number, "Maria Perez", "confirmed"]);
    const invoice = await owner.invoice.findUniqueOrThrow({ where: { id: ids.invoice }, include: { customer: true } });
    expect([invoice.customer.displayName, invoice.status]).toEqual(["Maria Perez", "partially_paid"]);
    const quote = await owner.quote.findUniqueOrThrow({ where: { id: ids.quote }, include: { customer: true } });
    expect([quote.customer.displayName, quote.status]).toEqual(["Hill Cafe", "pending_approval"]);
    expect(ids.conversation).toBeTruthy();
  });

  it("opens on the dashboard for the owner, not on the start steps", async () => {
    // The start page shows the steps to a person with tenant.manage until onboarding.closed is true (src/app/t/[slug]/page.tsx).
    const access = await staffAccess(copy.id, DEMO_LOGINS.owner.id, new Date());
    expect(access?.scopes.has("tenant.manage")).toBe(true);
    expect((await readSettings(copy.id)).find((setting) => setting.key === "onboarding.closed")?.value).toBe(true);
  });

  it("gives the demo logins a membership, without a password", async () => {
    for (const login of Object.values(DEMO_LOGINS)) {
      const user = await owner.appUser.findUniqueOrThrow({ where: { id: login.id }, include: { identities: true, memberships: true } });
      expect(user.isDemo).toBe(true);
      expect(user.identities).toEqual([]);
      expect(user.memberships.filter((membership) => membership.tenantId === copy.id && membership.status === "active")).toHaveLength(1);
    }
  });

  it("sends no email and makes no call to the embedding service through the adapters of the process (Done when 6)", () => {
    expect((emailSender() as FakeEmailSender).sent).toEqual([]);
    expect((embedder() as FakeEmbedder).embedded).toEqual([]);
  });

  it("has balances that equal the sum of the payments (Done when 7)", async () => {
    const invoices = await owner.invoice.findMany({ where: { tenantId: copy.id }, include: { allocations: { include: { payment: true } } } });
    const paid = (invoice: (typeof invoices)[number]) =>
      invoice.allocations.filter((entry) => entry.reversedAt === null && entry.payment.status === "succeeded").reduce((sum, entry) => sum + entry.amount, BigInt(0));
    const wrong = invoices.filter((invoice) => invoice.status !== "draft" && invoice.status !== "void" && invoice.balance !== invoice.total - paid(invoice));
    expect(wrong.map((invoice) => invoice.number)).toEqual([]);
    // Each customer: what is still to pay equals what was billed less what was paid.
    const customers = new Set(invoices.map((invoice) => invoice.customerId));
    for (const customer of customers) {
      const issued = invoices.filter((invoice) => invoice.customerId === customer && !["draft", "void"].includes(invoice.status));
      const balance = issued.reduce((sum, invoice) => sum + invoice.balance, BigInt(0));
      const billed = issued.reduce((sum, invoice) => sum + invoice.total, BigInt(0));
      expect(balance).toBe(billed - issued.reduce((sum, invoice) => sum + paid(invoice), BigInt(0)));
    }
  });
});
