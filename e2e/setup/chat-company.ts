// Prepares a company of e2e/chat-booking.spec.ts and e2e/chat-person.spec.ts with the code of the app (see
// roles-company.ts for why it runs in tsx): an owner, who also does the visits, a service with a price, a
// widget that only the test website may show, and the AI assistant switched on. Open from 08:00 to 18:00 every day in
// Chicago. No page saves a widget yet, and a production server takes only the stored operations of its pages.
// Prints JSON on its last line.

process.loadEnvFile(".env.local");
process.env.MOCK_API = "0";
process.env.LOG_LEVEL = "error";

/** The website of the tests, which the specs serve themselves. http://localhost is allowed outside production. */
const TEST_WEBSITE = "http://localhost:4173";
const ZONE = "America/Chicago";
const DAY = [{ from: "08:00", to: "18:00" }];

async function main() {
  const { createDatabase } = await import("@/platform/db");
  const { createLogin, createStaffCompany, staff } = await import("../../test/staff");
  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);
  const stamp = Date.now().toString(36);

  const office = await createLogin(owner, `Olga Office ${stamp}`);
  const company = await createStaffCompany(owner, office);
  const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, DAY]));
  await owner.tenant.update({ where: { id: company.id }, data: { timeZone: ZONE } });
  await owner.location.updateMany({
    where: { tenantId: company.id },
    data: { timeZone: ZONE, address: { line1: "9 Lake St", city: "Chicago", region: "IL", postalCode: "60601", country: "US" }, businessHours: { weekly, exceptions: [] } },
  });
  const run = async (query: string, variables: Record<string, unknown>, field: string) => {
    const answer = await staff(company.slug, office.cookie, query, variables);
    const payload = answer.data?.[field] as { errors?: unknown[] } | undefined;
    if (answer.errors || payload?.errors?.length) throw new Error(`${field}: ${JSON.stringify(answer)}`);
    return payload as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  };

  const service = await run(
    "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }",
    { input: { kind: "SERVICE", name: "Window cleaning", unit: "visit", durationMinutes: 60, price: { amount: "12000", currency: "USD" } } },
    "catalogItemSave",
  );
  const widget = await run(
    "mutation($input: WidgetInput!) { widgetSave(input: $input) { channelAccount { publicKey } errors { code reason } } }",
    { input: { name: "Website", allowedOrigins: [TEST_WEBSITE], greeting: "Hello! How can we help?" } },
    "widgetSave",
  );
  const agentId = ((await staff(company.slug, office.cookie, "{ aiAgents { id } }")).data!.aiAgents as { id: string }[])[0].id;
  await run("mutation($id: ID!, $input: AiAgentInput!) { aiAgentSave(id: $id, input: $input) { errors { code } } }", { id: agentId, input: { enabled: true } }, "aiAgentSave");

  await owner.$disconnect();
  process.stdout.write(
    `\n${JSON.stringify({
      slug: company.slug,
      office: office.cookie,
      officeName: office.fullName,
      zone: ZONE,
      serviceId: service.catalogItem.id,
      key: widget.channelAccount.publicKey,
    })}\n`,
  );
  process.exit(0);
}

void main();

export {};
