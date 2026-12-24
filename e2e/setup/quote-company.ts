// Prepares the company of the quote link in e2e/release-gate.spec.ts with the code of the app (see roles-company.ts for
// why it runs in tsx): an owner, a service, a customer and a sent quote, made through the real commands. Prints JSON on
// its last line: the address of the company, the session of the owner, the customer, and the token of the link.

export {};

process.loadEnvFile(".env.local");
// The real code, not the mock of .env.local; and no request logs in the JSON that the spec reads.
process.env.MOCK_API = "0";
process.env.LOG_LEVEL = "error";

const SERVICE = "mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }";
const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }";
const SAVE = "mutation($input: QuoteInput!) { quoteSave(input: $input) { quote { id } errors { code reason message } } }";
const SUBMIT = "mutation($id: ID!) { quoteSubmit(id: $id) { quote { status } errors { code reason message } } }";

async function main() {
  const { createDatabase } = await import("@/platform/db");
  const { createLogin, createStaffCompany, staff } = await import("../../test/staff");
  const { quoteLinkEnds, signLink } = await import("@/platform/links");
  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);

  const office = await createLogin(owner, "Quinn Quote");
  const company = await createStaffCompany(owner, office);
  const locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  const run = async (query: string, variables: Record<string, unknown>, field: string) => {
    const answer = await staff(company.slug, office.cookie, query, variables);
    if (answer.errors) throw new Error(JSON.stringify(answer.errors));
    const payload = answer.data![field] as { errors?: unknown[] } & Record<string, unknown>;
    if (payload.errors?.length) throw new Error(`${field}: ${JSON.stringify(payload.errors)}`);
    return payload;
  };
  const service = (await run(SERVICE, { input: { kind: "SERVICE", name: "Drain cleaning", unit: "visit", durationMinutes: 60, price: { amount: "14000", currency: "USD" } } }, "catalogItemSave")) as {
    catalogItem: { id: string };
  };
  const customer = `Rosa Link ${Date.now().toString(36)}`;
  const customerId = ((await run(CUSTOMER, { input: { kind: "PERSON", displayName: customer } }, "customerSave")) as { customer: { id: string } }).customer.id;
  const saved = (await run(SAVE, { input: { customerId, locationId, lines: [{ catalogItemId: service.catalogItem.id, quantity: "1" }] } }, "quoteSave")) as { quote: { id: string } };
  const submitted = (await run(SUBMIT, { id: saved.quote.id }, "quoteSubmit")) as { quote: { status: string } };
  if (submitted.quote.status !== "SENT") throw new Error(`The quote is ${submitted.quote.status}, not SENT.`);
  // The token of the link that the email carries; the worker sends that email later, so the link is signed here as
  // the email does it.
  const row = await owner.quote.findUniqueOrThrow({ where: { id: saved.quote.id }, include: { location: { select: { timeZone: true } } } });
  const token = signLink({ tenantId: company.id, kind: "q", recordId: row.id, linkVersion: row.linkVersion, expiresAt: quoteLinkEnds(row.validUntil, row.location.timeZone) });
  if (!token) throw new Error("No key to sign links: LINK_SIGNING_KEYS is not set.");
  await owner.$disconnect();
  process.stdout.write(`\n${JSON.stringify({ slug: company.slug, office: office.cookie, customer, token, quoteId: saved.quote.id })}\n`);
  process.exit(0);
}

void main();
