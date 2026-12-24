// Prepares the companies of e2e/dashboard.spec.ts with the code of the app (see roles-company.ts for why it runs in
// tsx). "full": an owner, an operations member and a specialist, a confirmed order with a visit today and a late task
// of the owner, all made through the real commands. "fresh" and "starter": new companies with nothing in them. All
// have closed the list of the setup, so their start page is the dashboard. Open all day, in a zone where it is midday (see
// test/midday-zone.ts), so the tests do not depend on the hour they run at. Prints JSON.
import { middayZone } from "../../test/midday-zone";

process.loadEnvFile(".env.local");
// The real code, not the mock of .env.local; and no request logs in the JSON that the spec reads.
process.env.MOCK_API = "0";
process.env.LOG_LEVEL = "error";

const ZONE = middayZone();
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
/** How soon the visit of today starts: within today in a zone where it is midday. */
const VISIT_IN_MINUTES = 30;
const ALL_DAY = [{ from: "00:00", to: "24:00" }];

const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";
const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id addresses { id } } errors { code } } }";
const ORDER = "mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id number } errors { code reason message } } }";
const HOLD = "mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id } errors { code reason message } } }";
const CONFIRM = "mutation($id: ID!) { orderConfirm(id: $id) { errors { code reason message } } }";
const TASK = "mutation($input: TaskInput!) { taskSave(input: $input) { task { id } errors { code reason message } } }";
const ME = "query { me { id } }";
const AGENTS = "query { aiAgents { id } }";
const AGENT_SAVE = "mutation($id: ID!, $input: AiAgentInput!) { aiAgentSave(id: $id, input: $input) { errors { code reason message } } }";
/** What AI cost "full" today, in US dollars: a quarter of the daily limit of 1 dollar. */
const AI_COST_TODAY_USD = 0.25;
const MICROS_PER_USD = 1_000_000;
const CLOSE_SETUP = 'mutation { tenantSettingSet(key: "onboarding.closed", value: true) { errors { code reason message } } }';

async function main() {
  const { createDatabase } = await import("@/platform/db");
  const { addMember, createLogin, createStaffCompany, staff } = await import("../../test/staff");
  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);
  const stamp = Date.now().toString(36);

  /** A company of its own owner, in the midday zone, open all day, with the list of the setup closed. */
  const company = async (name: string) => {
    const login = await createLogin(owner, name);
    const made = await createStaffCompany(owner, login);
    const location = await owner.location.findFirstOrThrow({ where: { tenantId: made.id } });
    const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));
    await owner.location.update({
      where: { id: location.id },
      data: { timeZone: ZONE, address: { line1: "1 Main St", city: "Chicago", region: "IL", postalCode: "60601", country: "US" }, businessHours: { weekly, exceptions: [] } },
    });
    await owner.tenant.update({ where: { id: made.id }, data: { timeZone: ZONE } });
    const run = async (query: string, variables: Record<string, unknown> = {}) => {
      const answer = await staff(made.slug, login.cookie, query, variables);
      if (answer.errors) throw new Error(JSON.stringify(answer.errors));
      const payload = Object.values(answer.data!)[0] as { errors?: unknown[] } | null;
      if (payload?.errors?.length) throw new Error(JSON.stringify(payload.errors));
      return answer.data!;
    };
    await run(CLOSE_SETUP);
    return { ...made, login, location, run };
  };

  const full = await company("Fay Full");
  const operations = await createLogin(owner, `Otto Operations ${stamp}`);
  await addMember(owner, full.id, operations, "operations");
  const crew = `Sid Specialist ${stamp}`;
  const specialistLogin = await createLogin(owner, crew);
  const specialist = await addMember(owner, full.id, specialistLogin, "specialist");

  const serviceId = (await full.run(SERVICE, { input: { kind: "SERVICE", name: "Pipe check", unit: "visit", durationMinutes: 30, price: { amount: "10000", currency: "USD" } } }))
    .catalogItemSave.catalogItem.id;
  const customer = `Cora Client ${stamp}`;
  const saved = (
    await full.run(CUSTOMER, {
      input: { kind: "PERSON", displayName: customer, addresses: [{ address: { line1: "5 Elm St", city: "Chicago", region: "IL", postalCode: "60602", country: "US" } }] },
    })
  ).customerSave.customer;
  const order = (
    await full.run(ORDER, { input: { customerId: saved.id, addressId: saved.addresses[0].id, locationId: full.location.id, lines: [{ catalogItemId: serviceId, quantity: "1", fulfilment: "APPOINTMENT" }] } })
  ).orderCreate.salesOrder;
  const startsAt = new Date(Math.ceil((Date.now() + VISIT_IN_MINUTES * MINUTE_MS) / (15 * MINUTE_MS)) * 15 * MINUTE_MS);
  await full.run(HOLD, {
    input: {
      kind: "ON_SITE",
      addressId: saved.addresses[0].id,
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 30 * MINUTE_MS).toISOString(),
      locationId: full.location.id,
      employeeIds: [specialist.employeeId],
      orderId: order.id,
    },
  });
  await full.run(CONFIRM, { id: order.id });
  const task = `Call back ${customer}`;
  const me = (await full.run(ME)).me.id;
  await full.run(TASK, { input: { title: task, subject: { type: "SALES_ORDER", id: order.id }, assigneeId: me, dueAt: new Date(Date.now() - DAY_MS).toISOString() } });

  // PILOT-F7.D20: the assistant is on, and AI cost a quarter of the daily limit today. No command makes a run without
  // a model, so the run of today is written as the worker writes it.
  const agentId = (await full.run(AGENTS)).aiAgents[0].id as string;
  await full.run(AGENT_SAVE, { id: agentId, input: { enabled: true, operatingHours: { mode: "always" } } });
  await owner.aiRun.create({
    data: {
      id: crypto.randomUUID(),
      tenantId: full.id,
      aiAgentId: agentId,
      model: "fake:written",
      promptVersion: "e2e",
      outcome: "replied",
      inputTokens: 1,
      outputTokens: 1,
      costMicros: BigInt(AI_COST_TODAY_USD * MICROS_PER_USD),
      latencyMs: 1,
    },
  });

  const fresh = await company("Nia New");
  // Its own company, because its owner hides the card Getting started (PILOT-F7.D19) while the others look at theirs.
  const starter = await company("Hal Hide");
  await owner.$disconnect();
  process.stdout.write(
    `\n${JSON.stringify({
      full: { slug: full.slug, owner: full.login.cookie, operations: operations.cookie, specialist: specialistLogin.cookie, crew, customer, order: order.number, task },
      fresh: { slug: fresh.slug, owner: fresh.login.cookie },
      starter: { slug: starter.slug, owner: starter.login.cookie },
    })}\n`,
  );
  process.exit(0);
}

void main();
