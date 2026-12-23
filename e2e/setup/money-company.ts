// Prepares the company of e2e/request-to-payment.spec.ts with the code of the app (see roles-company.ts for why it runs
// in tsx): an office owner, a specialist, a service with 8.875% tax, customers with and without an email, and orders
// made through the real commands in the states the variants start from. Open all day, in a zone where it is
// midday (see test/midday-zone.ts). Prints JSON on its last line.
import { middayZone } from "../../test/midday-zone";

process.loadEnvFile(".env.local");
// The real code, not the mock of .env.local; and no request logs in the JSON that the spec reads.
process.env.MOCK_API = "0";
process.env.LOG_LEVEL = "error";

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const zone = middayZone();

const ORDER = "mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id number total { amount } } errors { code reason message } } }";
const HOLD = "mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id } errors { code reason message } } }";
const CONFIRM = "mutation($id: ID!) { orderConfirm(id: $id) { errors { code reason message } } }";
const START = "mutation($id: ID!, $occurredAt: DateTime!) { appointmentStart(id: $id, occurredAt: $occurredAt) { errors { code reason message } } }";
const FINISH = "mutation($id: ID!, $occurredAt: DateTime!) { appointmentFinish(id: $id, occurredAt: $occurredAt) { errors { code reason message } } }";
const PAY = "mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { payment { id } errors { code reason message } } }";

const QUOTE_SAVE = "mutation($input: QuoteInput!) { quoteSave(input: $input) { quote { id } errors { code reason message } } }";
const QUOTE_SUBMIT = "mutation($id: ID!) { quoteSubmit(id: $id) { quote { number publicUrl } errors { code reason message } } }";

async function main() {
  const { createDatabase } = await import("@/platform/db");
  const { addMember, createLogin, createStaffCompany, staff } = await import("../../test/staff");
  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);

  const office = await createLogin(owner, "Mira Money");
  const company = await createStaffCompany(owner, office);
  const location = await owner.location.findFirstOrThrow({ where: { tenantId: company.id } });
  const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));
  await owner.location.update({
    where: { id: location.id },
    data: { timeZone: zone, address: { line1: "9 Lake St", city: "Chicago", region: "IL", postalCode: "60601", country: "US" }, businessHours: { weekly, exceptions: [] } },
  });
  await owner.tenant.update({ where: { id: company.id }, data: { timeZone: zone } });
  const run = async (query: string, variables: Record<string, unknown>, field?: string) => {
    const answer = await staff(company.slug, office.cookie, query, variables);
    if (answer.errors) throw new Error(JSON.stringify(answer.errors));
    const payload = field ? (answer.data![field] as { errors?: unknown[] }) : null;
    if (payload?.errors?.length) throw new Error(`${field}: ${JSON.stringify(payload.errors)}`);
    return answer.data!;
  };
  const stamp = Date.now().toString(36);
  // The company starts with 0% from its first day, which is newer than any day before it. Raising that rate itself
  // gives 8.875% at every hour; a rate from "yesterday" in UTC lost to it whenever that day came before the first.
  const { taxRates } = (await run("{ taxRates { id validFrom version taxCategory } }", {})) as { taxRates: { id: string; validFrom: string; version: number; taxCategory: string }[] };
  const standard = taxRates.find((rate) => rate.taxCategory === "standard")!;
  await run(
    `mutation { taxRateSave(id: "${standard.id}", jurisdiction: "US", taxCategory: "standard", rate: "0.08875", validFrom: "${standard.validFrom}", version: ${standard.version}) { errors { code } } }`,
    {},
    "taxRateSave",
  );
  const service = "Faucet repair";
  const serviceId = (
    await run(
      "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }",
      {
        input: { kind: "SERVICE", name: service, unit: "visit", durationMinutes: 30, price: { amount: "12000", currency: "USD" } },
      },
      "catalogItemSave",
    )
  ).catalogItemSave.catalogItem.id;

  const specialistLogin = await createLogin(owner, `Sam Specialist ${stamp}`);
  const specialist = await addMember(owner, company.id, specialistLogin, "specialist");

  const customer = async (name: string, email: string | null) => {
    const contacts = email ? [{ kind: "EMAIL", value: email, isPrimary: true }] : [];
    const id = (
      await run(
        "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }",
        { input: { kind: "PERSON", displayName: name, contacts } },
        "customerSave",
      )
    ).customerSave.customer.id as string;
    return { id, name, email };
  };
  const customers = {
    full: await customer(`Fay Full ${stamp}`, `fay-${stamp}@company.example`),
    voided: await customer(`Vic Void ${stamp}`, `vic-${stamp}@company.example`),
    noEmail: await customer(`Nina NoEmail ${stamp}`, null),
    failing: await customer(`Finn Fails ${stamp}`, `finn-${stamp}@company.example`),
    cancel: await customer(`Cal Cancel ${stamp}`, `cal-${stamp}@company.example`),
  };

  /** A confirmed order with a visit of the specialist from `startsAt`, 30 minutes long. */
  const planned = async (customerId: string, startsAt: Date) => {
    const order = (
      await run(ORDER, { input: { customerId, locationId: location.id, lines: [{ catalogItemId: serviceId, quantity: "1", fulfilment: "APPOINTMENT" }] } }, "orderCreate")
    ).orderCreate.salesOrder;
    const visit = (
      await run(
        HOLD,
        {
          input: {
            kind: "ON_PREMISES",
            startsAt: startsAt.toISOString(),
            endsAt: new Date(startsAt.getTime() + 30 * MINUTE_MS).toISOString(),
            locationId: location.id,
            employeeIds: [specialist.employeeId],
            orderId: order.id,
          },
        },
        "appointmentHold",
      )
    ).appointmentHold.appointment.id as string;
    await run(CONFIRM, { id: order.id }, "orderConfirm");
    return { id: order.id as string, number: order.number as string, total: order.total.amount as string, visitId: visit };
  };
  /** A finished order, which has its draft invoice; with cash for the order taken during the visit, if given. */
  const finished = async (customerId: string, cash: "full" | null = null) => {
    // Begun a few minutes ago; when it is finished its time is free for the next one.
    const order = await planned(customerId, new Date(Date.now() - 5 * MINUTE_MS));
    await run(START, { id: order.visitId, occurredAt: new Date().toISOString() }, "appointmentStart");
    if (cash === "full")
      await run(PAY, { input: { customerId, method: "CASH", amount: { amount: order.total, currency: "USD" }, allocations: [], orderId: order.id } }, "paymentRecordOffline");
    await run(FINISH, { id: order.visitId, occurredAt: new Date().toISOString() }, "appointmentFinish");
    return order;
  };

  const orders = {
    full: await finished(customers.full.id, "full"),
    voided: await finished(customers.voided.id),
    noEmail: await finished(customers.noEmail.id),
    failing: await finished(customers.failing.id),
    cancelBefore: await planned(customers.cancel.id, new Date(Date.now() + 2 * DAY_MS)),
    // Started and left running, so it is cancelled after the visit started.
    cancelAfter: await planned(customers.cancel.id, new Date(Date.now() - 5 * MINUTE_MS)),
  };
  await run(START, { id: orders.cancelAfter.visitId, occurredAt: new Date().toISOString() }, "appointmentStart");
  // A quote sent to the customer, whose link the customer opens and accepts (PILOT-F4.5).
  const quoteId = (
    await run(QUOTE_SAVE, { input: { customerId: customers.full.id, locationId: location.id, lines: [{ catalogItemId: serviceId, quantity: "1" }] } }, "quoteSave")
  ).quoteSave.quote.id as string;
  const sent = (await run(QUOTE_SUBMIT, { id: quoteId }, "quoteSubmit")).quoteSubmit.quote as { number: string; publicUrl: string | null };
  const quote = { id: quoteId, number: sent.number, link: sent.publicUrl };
  await owner.$disconnect();
  process.stdout.write(
    `\n${JSON.stringify({ slug: company.slug, office: office.cookie, specialist: { cookie: specialistLogin.cookie, name: specialistLogin.fullName }, service, customers, orders, quote })}\n`,
  );
  process.exit(0);
}

void main();
