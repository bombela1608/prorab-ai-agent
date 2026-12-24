import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
// The staff endpoint first: it loads the modules in the order of the app, which their links to each other need.
import "@/platform/graphql/endpoints";
import { registerHandlers } from "@/handlers";
import { readSettings } from "@/modules/company/queries";
import { receiveVisitorMessage, visitorContext } from "@/modules/conversations/visitor";
import { readOwnerDashboard } from "@/modules/reports/dashboard";
import { visitFits } from "@/modules/schedule/conflicts";
import { staffAccess, staffContext } from "@/modules/team/access";
import { executeCommand } from "@/platform/commands";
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

// A model of AI_MODEL is set, as on production: the copy must never call it, during the build or after (PILOT-B11).
const provider = vi.hoisted(() => ({ model: null as unknown as ReturnType<typeof import("@/modules/ai/model/fake").createFakeLanguageModel> }));
vi.mock("@/modules/ai/model/select", async () => {
  const { createFakeLanguageModel } = await import("@/modules/ai/model/fake");
  provider.model = createFakeLanguageModel({ id: "fake:provider" });
  return { languageModels: () => ({ main: provider.model, fallback: null }) };
});

const owner = createDatabase(inject("ownerDatabaseUrl"));
let copy: { id: string; slug: string };

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  registerHandlers(eventBus());
  const started = Date.now();
  copy = await buildDemoCompany({ slug: `demo-test-${newId().slice(-12)}`, bus: eventBus() });
  // The time and size of a copy, for the pull request: both grow the database each night until the purge.
  const rows = await owner.$queryRaw<{ n: number }[]>`
    select sum((xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I where tenant_id = %L', c.table_name, ${copy.id}::text), false, true, '')))[1]::text::int)::int as n
    from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'tenant_id' and t.table_type = 'BASE TABLE'`;
  console.log(`Demo copy built in ${Math.round((Date.now() - started) / 1000)} s with ${rows[0].n} rows.`);
}, 600_000);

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

type Money = { amount: bigint };
/** The fields of ownerDashboard that the test reads; the blocks are read when asked, so most are promises. */
interface Board {
  revenue: Money;
  activeOrders: number;
  newLeads: number;
  unpaid: Money;
  overdue: Money;
  attention: Promise<unknown[]>;
  weeks: Promise<{ start: string; revenue: Money; newLeads: number }[]>;
  pipeline: Promise<{ count: number }[]>;
  orderStatuses: Promise<{ status: string; count: number }[]>;
  topUnpaid: Promise<unknown[]>;
  recentActivity(first: number): Promise<unknown[]>;
  cashWeek: Promise<{ amount: Money }[]>;
  conversion: Promise<{ leads: number; quoted: number; won: number }>;
  teamToday: Promise<{ visits: number; status: string }[]>;
  newCustomers: Promise<{ count: number }>;
  topCustomers: Promise<unknown[]>;
}

describe("a copy of the demo company", () => {
  it("is a demo company of Los Angeles with a year of work", async () => {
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
    expect(sizes).toMatchObject({ locations: 3, employees: 14, documents: 7 });
    expect(sizes.customers).toBeGreaterThanOrEqual(150);
    expect(sizes.customers).toBeLessThanOrEqual(250);
    expect(sizes.orders).toBeGreaterThanOrEqual(400);
    // The full calendar of the coming days has about 4 visits a day for each field worker (PILOT-B6).
    expect(sizes.orders).toBeLessThanOrEqual(950);
    expect(sizes.leads).toBeGreaterThanOrEqual(150);
    expect(sizes.invoices).toBeGreaterThanOrEqual(300);
    expect(sizes.conversations).toBeGreaterThanOrEqual(40);
    // Some customers have a second address and a second contact.
    expect(await count("customer_address")).toBeGreaterThan(sizes.customers);
    expect(await count("customer_contact")).toBeGreaterThan(2 * sizes.customers);
  });

  it("has 12 months of visits, visits for 2 weeks, and visits today for each field worker who is not away", async () => {
    const visits = await owner.appointment.findMany({ where: { tenantId: copy.id }, select: { startsAt: true } });
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const first = Math.min(...visits.map((visit) => visit.startsAt.getTime()));
    const last = Math.max(...visits.map((visit) => visit.startsAt.getTime()));
    expect((now - first) / day).toBeGreaterThan(340);
    expect((last - now) / day).toBeGreaterThan(12);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: DEMO_COMPANY.timeZone }).format(new Date());
    const todays = await owner.appointmentAssignment.findMany({
      where: { tenantId: copy.id, appointment: { status: { in: ["scheduled", "held"] } } },
      select: { appointment: { select: { startsAt: true } }, employee: { select: { fullName: true } } },
    });
    const working = new Set(todays.filter((row) => new Intl.DateTimeFormat("en-CA", { timeZone: DEMO_COMPANY.timeZone }).format(row.appointment.startsAt) === today).map((row) => row.employee.fullName));
    // Marco Ruiz is on vacation today; the dispatcher stays in the office.
    expect([...working].sort()).toEqual(["Dina Roy", "Luis Garcia", "Nina Brandt", "Omar Aziz", "Priya Shah", "Sam Lee", "Tom Becker"]);
  });

  it("has a busy calendar this week and next: two visits or more a day for each field worker who is not away", async () => {
    const zone = DEMO_COMPANY.timeZone;
    const dayOf = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(date);
    const visits = await owner.appointmentAssignment.findMany({
      where: { tenantId: copy.id, appointment: { status: { in: ["scheduled", "held"] }, startsAt: { gt: new Date() } } },
      select: { appointment: { select: { startsAt: true } }, employee: { select: { fullName: true } } },
    });
    const perDay = new Map<string, number>();
    for (const visit of visits) {
      const key = `${visit.employee.fullName}|${dayOf(visit.appointment.startsAt)}`;
      perDay.set(key, (perDay.get(key) ?? 0) + 1);
    }
    // Tomorrow: every field worker who is not away has at least two visits, unless tomorrow is a Sunday.
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    if (new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short" }).format(tomorrow) !== "Sun") {
      const away = await owner.timeOff.findMany({ where: { tenantId: copy.id, startsAt: { lte: tomorrow }, endsAt: { gt: tomorrow } }, select: { employee: { select: { fullName: true } } } });
      const awayNames = new Set(away.map((row) => row.employee.fullName));
      const workers = ["Dina Roy", "Luis Garcia", "Sam Lee", "Omar Aziz", "Priya Shah", "Marco Ruiz", "Nina Brandt", "Tom Becker"].filter((name) => !awayNames.has(name));
      expect(workers.filter((name) => (perDay.get(`${name}|${dayOf(tomorrow)}`) ?? 0) < 2)).toEqual([]);
    }
    expect(visits.length).toBeGreaterThan(150);
  });

  it("gives each field worker three visits or more a working day on average in the coming days", async () => {
    const zone = DEMO_COMPANY.timeZone;
    const dayOf = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(date);
    const today = dayOf(new Date());
    const visits = await owner.appointmentAssignment.findMany({
      where: { tenantId: copy.id, appointment: { status: { in: ["scheduled", "held"] }, startsAt: { gt: new Date() } } },
      select: { appointment: { select: { startsAt: true } }, employee: { select: { fullName: true } } },
    });
    const away = await owner.timeOff.findMany({ where: { tenantId: copy.id }, select: { startsAt: true, endsAt: true, employee: { select: { fullName: true } } } });
    const workers = ["Dina Roy", "Luis Garcia", "Sam Lee", "Omar Aziz", "Priya Shah", "Marco Ruiz", "Nina Brandt", "Tom Becker"];
    // From tomorrow for 12 days, as far as the full calendar reaches, without Sundays and days away.
    let workerDays = 0;
    let count = 0;
    for (let offset = 1; offset <= 12; offset++) {
      const noon = new Date(Date.parse(`${today}T12:00:00Z`) + offset * 86_400_000);
      const day = noon.toISOString().slice(0, 10);
      if (noon.getUTCDay() === 0) continue;
      for (const worker of workers) {
        if (away.some((row) => row.employee.fullName === worker && dayOf(row.startsAt) <= day && dayOf(new Date(row.endsAt.getTime() - 1)) >= day)) continue;
        workerDays += 1;
        count += visits.filter((visit) => visit.employee.fullName === worker && dayOf(visit.appointment.startsAt) === day).length;
      }
    }
    expect(workerDays).toBeGreaterThan(60);
    expect(count / workerDays).toBeGreaterThanOrEqual(3);
  });

  it("has visits today at each location, so the calendar of any location shows work", async () => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: DEMO_COMPANY.timeZone }).format(new Date());
    const visits = await owner.appointment.findMany({ where: { tenantId: copy.id, status: { in: ["scheduled", "held"] } }, select: { startsAt: true, location: { select: { name: true } } } });
    const places = new Set(visits.filter((visit) => new Intl.DateTimeFormat("en-CA", { timeZone: DEMO_COMPANY.timeZone }).format(visit.startsAt) === today).map((visit) => visit.location.name));
    const locations = await owner.location.findMany({ where: { tenantId: copy.id, archivedAt: null }, select: { name: true } });
    expect([...places].sort()).toEqual(locations.map((location) => location.name).sort());
  });

  it("leaves room to travel between the visits of each employee, so no visit of the calendar is marked with travel_time", async () => {
    const marked = await withTenant(copy.id, async (tx) => {
      const visits = await tx.appointment.findMany({ where: { status: { in: ["held", "scheduled", "en_route", "arrived", "in_progress"] } }, select: { id: true, kind: true, status: true, addressId: true, locationId: true, orderId: true, startsAt: true, endsAt: true, holdExpiresAt: true, location: { select: { timeZone: true, businessHours: true } }, assignments: { select: { employeeId: true } } } });
      const fits = await visitFits(tx, { tenantId: copy.id, now: new Date() }, visits);
      return visits.filter((visit) => fits.get(visit.id)!.conflicts.includes("travel_time")).length;
    });
    expect(marked).toBe(0);
  });

  it("has a member for each role, chats with a person now, and tasks of the specialist", async () => {
    const roles = await owner.membership.findMany({ where: { tenantId: copy.id, status: "active" }, select: { role: { select: { key: true } } } });
    expect(new Set(roles.map((row) => row.role.key))).toEqual(new Set(["owner", "admin", "operations", "finance", "hr", "specialist"]));
    expect(await owner.conversation.count({ where: { tenantId: copy.id, status: "human_active" } })).toBeGreaterThanOrEqual(3);
    expect(await owner.conversation.count({ where: { tenantId: copy.id, status: "human_queued" } })).toBeGreaterThanOrEqual(3);
    expect(await owner.message.count({ where: { tenantId: copy.id } })).toBeGreaterThan(130);
    const dina = await owner.membership.findFirstOrThrow({ where: { tenantId: copy.id, userId: DEMO_LOGINS.specialist.id }, select: { id: true } });
    expect(await owner.task.count({ where: { tenantId: copy.id, assigneeMembershipId: dina.id, doneAt: null } })).toBeGreaterThanOrEqual(4);
    expect(await owner.quote.count({ where: { tenantId: copy.id, status: "draft" } })).toBeGreaterThanOrEqual(2);
    expect(await owner.quote.count({ where: { tenantId: copy.id, status: { in: ["sent", "viewed"] } } })).toBeGreaterThanOrEqual(4);
    expect(await owner.lead.count({ where: { tenantId: copy.id, status: "new" } })).toBeGreaterThanOrEqual(8);
  });

  it("uses only invented emails at demo.example and phones of 555-0100 to 555-0199", async () => {
    const contacts = await owner.customerContact.findMany({ where: { tenantId: copy.id }, select: { kind: true, valueNormalized: true } });
    const leads = await owner.lead.findMany({ where: { tenantId: copy.id }, select: { contactEmail: true, contactPhone: true } });
    const emails = [...contacts.filter((contact) => contact.kind === "email").map((contact) => contact.valueNormalized), ...leads.flatMap((lead) => (lead.contactEmail ? [lead.contactEmail] : []))];
    const phones = [...contacts.filter((contact) => contact.kind === "phone").map((contact) => contact.valueNormalized), ...leads.flatMap((lead) => (lead.contactPhone ? [lead.contactPhone] : []))];
    const logins = await owner.appUser.findMany({ where: { id: { in: Object.values(DEMO_LOGINS).map((login) => login.id) } }, select: { email: true } });
    expect([...emails, ...logins.map((login) => login.email)].filter((email) => !email.endsWith("@demo.example"))).toEqual([]);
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
    // The phone tour opens the first visit of the order (PILOT-F11): Dina Roy's visit of today.
    const visit = await owner.appointment.findFirstOrThrow({ where: { orderId: ids.order }, orderBy: { startsAt: "asc" }, include: { assignments: { include: { employee: true } } } });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: DEMO_COMPANY.timeZone }).format(new Date());
    expect(new Intl.DateTimeFormat("en-CA", { timeZone: DEMO_COMPANY.timeZone }).format(visit.startsAt)).toBe(today);
    expect(visit.assignments.map((entry) => entry.employee.fullName)).toContain(DEMO_LOGINS.specialist.fullName);
  });

  it("fills every block of the owner's dashboard, with each of the 8 weeks and the last 30 days", async () => {
    const access = (await staffAccess(copy.id, DEMO_LOGINS.owner.id, new Date()))!;
    const context = staffContext(copy.id, access, newId(), null);
    const to = new Intl.DateTimeFormat("en-CA", { timeZone: DEMO_COMPANY.timeZone }).format(new Date());
    const from = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC" }).format(new Date(Date.parse(`${to}T12:00:00Z`) - 29 * 86_400_000));
    const board = (await readOwnerDashboard(context, { period: { from, to } })) as unknown as Board;
    const amount = (money: Money) => Number(money.amount);
    expect(amount(board.revenue)).toBeGreaterThan(0);
    expect(board.activeOrders).toBeGreaterThan(0);
    expect(board.newLeads).toBeGreaterThan(0);
    expect(amount(board.unpaid)).toBeGreaterThan(0);
    expect(amount(board.overdue)).toBeGreaterThan(0);
    expect((await board.attention).length).toBeGreaterThan(0);
    const weeks = await board.weeks;
    expect(weeks).toHaveLength(8);
    expect(weeks.filter((week) => amount(week.revenue) === 0 || week.newLeads === 0)).toEqual([]);
    const pipeline = await board.pipeline;
    expect(pipeline.filter((row) => row.count > 0).length).toBeGreaterThanOrEqual(5);
    const orders = Object.fromEntries((await board.orderStatuses).map((row) => [row.status, row.count]));
    expect([orders.REQUESTED, orders.CONFIRMED, orders.IN_PROGRESS].every((count) => count > 0)).toBe(true);
    expect((await board.topUnpaid).length).toBeGreaterThan(0);
    expect((await board.recentActivity(10)).length).toBe(10);
    expect((await board.cashWeek).some((row) => amount(row.amount) > 0)).toBe(true);
    const conversion = await board.conversion;
    expect([conversion.leads, conversion.quoted, conversion.won].every((count) => count > 0)).toBe(true);
    const team = await board.teamToday;
    expect(team.some((row) => row.visits > 0)).toBe(true);
    expect(team.some((row) => row.status !== team[0].status)).toBe(true);
    expect((await board.newCustomers).count).toBeGreaterThan(0);
    expect((await board.topCustomers).length).toBeGreaterThan(0);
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

  it("has the assistant's week, and once built hands a new chat to a person without calling a model", async () => {
    expect(await owner.aiRun.count({ where: { tenantId: copy.id, model: "fake:demo" } })).toBeGreaterThan(0);
    const widget = await owner.channelAccount.findFirstOrThrow({ where: { tenantId: copy.id, kind: "web" }, select: { id: true } });
    const written = await executeCommand(
      receiveVisitorMessage,
      visitorContext(copy.id, newId()),
      { channelId: widget.id, visitorHash: `visitor-${newId()}`, clientId: newId(), body: "Can someone come tomorrow?" },
      { idempotencyKey: newId() },
    );
    if (!written.ok) throw new Error(JSON.stringify(written.errors));
    const conversationId = (written.value as { conversationId: string }).conversationId;
    while ((await eventBus().deliver(new Date(), { tenantId: copy.id })) > 0);
    expect((await owner.conversation.findUniqueOrThrow({ where: { id: conversationId } })).status).toBe("human_queued");
    expect(await owner.aiRun.count({ where: { conversationId } })).toBe(0);
    expect(provider.model.requests).toEqual([]);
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
