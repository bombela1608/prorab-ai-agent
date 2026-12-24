// Prepares the company of e2e/quote-to-payment.spec.ts with the code of the app (see roles-company.ts for why it runs
// in tsx): an office owner, a specialist whose quotes need an approval, a service with 8.875% tax, and a customer with
// an email. Open all day, in a zone where it is midday (see test/midday-zone.ts). Prints JSON on its last line.
import { middayZone } from "../../test/midday-zone";

process.loadEnvFile(".env.local");
// The real code, not the mock of .env.local; and no request logs in the JSON that the spec reads.
process.env.MOCK_API = "0";
process.env.LOG_LEVEL = "error";

const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const zone = middayZone();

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
  // As in money-company.ts: the rate of the first day is raised, so 8.875% holds at every hour.
  const { taxRates } = (await run("{ taxRates { id validFrom version taxCategory } }", {})) as { taxRates: { id: string; validFrom: string; version: number; taxCategory: string }[] };
  const standard = taxRates.find((rate) => rate.taxCategory === "standard")!;
  await run(
    `mutation { taxRateSave(id: "${standard.id}", jurisdiction: "US", taxCategory: "standard", rate: "0.08875", validFrom: "${standard.validFrom}", version: ${standard.version}) { errors { code } } }`,
    {},
    "taxRateSave",
  );
  const service = "Water heater flush";
  const serviceId = (
    await run(
      "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }",
      { input: { kind: "SERVICE", name: service, unit: "visit", durationMinutes: 30, price: { amount: "12000", currency: "USD" } } },
      "catalogItemSave",
    )
  ).catalogItemSave.catalogItem.id as string;

  // A specialist sends no quote without an approval: their limit is zero (PILOT-B4).
  const specialistLogin = await createLogin(owner, `Sam Specialist ${stamp}`);
  const specialist = await addMember(owner, company.id, specialistLogin, "specialist");

  // The specialist adds the customer: a specialist reads and quotes only their own customers.
  const email = `quinn-${stamp}@company.example`;
  const added = await staff(company.slug, specialistLogin.cookie, "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }", {
    input: { kind: "PERSON", displayName: `Quinn Quote ${stamp}`, contacts: [{ kind: "EMAIL", value: email, isPrimary: true }] },
  });
  if (added.errors || added.data!.customerSave.errors.length) throw new Error(JSON.stringify(added));
  const customerId = added.data!.customerSave.customer.id as string;

  await owner.$disconnect();
  process.stdout.write(
    `\n${JSON.stringify({
      tenantId: company.id,
      slug: company.slug,
      office: office.cookie,
      specialist: { cookie: specialistLogin.cookie, employeeId: specialist.employeeId },
      locationId: location.id,
      service: { id: serviceId, name: service },
      customer: { id: customerId, email },
    })}\n`,
  );
  process.exit(0);
}

void main();
