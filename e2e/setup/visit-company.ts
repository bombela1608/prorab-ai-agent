// Prepares the company of e2e/visit.spec.ts with the code of the app (see roles-company.ts for why it runs in tsx):
// an office owner, a specialist for each scenario with a login and an employee, a service, a customer and visits made
// through the real commands. Open all day, in a zone where it is midday (see test/midday-zone.ts), so the tests do not depend on the hour they run at. Prints JSON.
import { dateInZone, zonedToUtcOrThrow } from "../../src/platform/time/zones";
import { middayZone } from "../../test/midday-zone";

process.loadEnvFile(".env.local");
// The real code, not the mock of .env.local; and no request logs in the JSON that the spec reads.
process.env.MOCK_API = "0";
process.env.LOG_LEVEL = "error";

const ZONE = middayZone();
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const ALL_DAY = [{ from: "00:00", to: "24:00" }];

const HOLD = "mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id } errors { code reason message } } }";
const ORDER = "mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id number } errors { code reason message } } }";
const CONFIRM = "mutation($id: ID!) { orderConfirm(id: $id) { errors { code reason message } } }";
const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";
const CLOSE_SETUP = 'mutation { tenantSettingSet(key: "onboarding.closed", value: true) { errors { code reason message } } }';
const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id addresses { id } } errors { code } } }";

async function main() {
  const { createDatabase } = await import("@/platform/db");
  const { addMember, createLogin, createStaffCompany, staff } = await import("../../test/staff");
  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);

  const office = await createLogin(owner, "Olga Office");
  const company = await createStaffCompany(owner, office);
  const location = await owner.location.findFirstOrThrow({ where: { tenantId: company.id } });
  const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));
  await owner.location.update({
    where: { id: location.id },
    data: { timeZone: ZONE, address: { line1: "1 Main St", city: "Chicago", region: "IL", postalCode: "60601", country: "US" }, businessHours: { weekly, exceptions: [] } },
  });
  await owner.tenant.update({ where: { id: company.id }, data: { timeZone: ZONE } });
  const run = async (query: string, variables: Record<string, unknown>) => {
    const answer = await staff(company.slug, office.cookie, query, variables);
    if (answer.errors) throw new Error(JSON.stringify(answer.errors));
    return answer.data!;
  };
  const stamp = Date.now().toString(36);
  const serviceId = (await run(SERVICE, { input: { kind: "SERVICE", name: "Pipe check", unit: "visit", durationMinutes: 30, price: { amount: "10000", currency: "USD" } } }))
    .catalogItemSave.catalogItem.id;
  const customer = `Cora Client ${stamp}`;
  // A visit at the customer's address has the whole way: On my way, Arrived, Start, Finish.
  const saved = (
    await run(CUSTOMER, {
      input: { kind: "PERSON", displayName: customer, addresses: [{ address: { line1: "5 Elm St", city: "Chicago", region: "IL", postalCode: "60602", country: "US" } }] },
    })
  ).customerSave.customer;
  const customerId = saved.id;
  const addressId = saved.addresses[0].id;

  /** A specialist with a login and an employee. */
  const people: Record<string, { cookie: string; employeeId: string; membershipId: string; name: string }> = {};
  for (const [key, name] of [
    ["phone", `Sid Phone ${stamp}`],
    ["office", `Abe Office ${stamp}`],
    ["moves", `Moe Moves ${stamp}`],
    ["leaver", `Lea Leaves ${stamp}`],
    ["taker", `Tara Takes ${stamp}`],
    ["planned", `Pia Planned ${stamp}`],
  ] as const) {
    const login = await createLogin(owner, name);
    const member = await addMember(owner, company.id, login, "specialist");
    people[key] = { cookie: login.cookie, employeeId: member.employeeId, membershipId: member.membershipId, name };
  }

  /** A confirmed order with one visit of an employee from `startsAt`, 30 minutes long. */
  const visit = async (employeeId: string, startsAt: Date) => {
    const order = (await run(ORDER, { input: { customerId, addressId, locationId: location.id, lines: [{ catalogItemId: serviceId, quantity: "1", fulfilment: "APPOINTMENT" }] } }))
      .orderCreate;
    if (order.errors.length) throw new Error(JSON.stringify(order.errors));
    const held = (
      await run(HOLD, {
        input: {
          kind: "ON_SITE",
          addressId,
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + 30 * MINUTE_MS).toISOString(),
          locationId: location.id,
          employeeIds: [employeeId],
          orderId: order.salesOrder.id,
        },
      })
    ).appointmentHold;
    if (held.errors.length) throw new Error(JSON.stringify(held.errors));
    const confirmed = (await run(CONFIRM, { id: order.salesOrder.id })).orderConfirm;
    if (confirmed.errors.length) throw new Error(JSON.stringify(confirmed.errors));
    return { id: held.appointment.id as string, orderId: order.salesOrder.id as string, orderNumber: order.salesOrder.number as string, startsAt: startsAt.toISOString() };
  };
  const now = Date.now();
  // Quarter hours from now, so the times read well; a few days ahead at fixed local times.
  const soon = (minutes: number) => new Date(Math.ceil((now + minutes * MINUTE_MS) / (15 * MINUTE_MS)) * 15 * MINUTE_MS);
  const day = (days: number, time: string) => zonedToUtcOrThrow(dateInZone(new Date(now + days * DAY_MS), ZONE), time, ZONE);

  const visits = {
    phone: await visit(people.phone.employeeId, soon(15)),
    offline: await visit(people.phone.employeeId, soon(60)),
    // Begun 10 minutes ago: the customer can be absent.
    absent: await visit(people.office.employeeId, new Date(now - 10 * MINUTE_MS)),
    reported: await visit(people.office.employeeId, soon(45)),
    move: await visit(people.moves.employeeId, day(3, "10:00")),
    cancel: await visit(people.moves.employeeId, day(5, "10:00")),
    handedOver: await visit(people.leaver.employeeId, day(4, "10:00")),
    stays: await visit(people.leaver.employeeId, day(4, "13:00")),
    takerBusy: await visit(people.taker.employeeId, day(4, "13:15")),
  };
  // The owner has closed the list of the setup, so the start page shows today's visits (e2e/visit.spec.ts, @release-gate).
  const closed = (await run(CLOSE_SETUP, {})).tenantSettingSet;
  if (closed.errors.length) throw new Error(JSON.stringify(closed.errors));
  await owner.$disconnect();
  process.stdout.write(`\n${JSON.stringify({ slug: company.slug, zone: ZONE, office: office.cookie, customer, service: "Pipe check", people, visits })}\n`);
  process.exit(0);
}

void main();
