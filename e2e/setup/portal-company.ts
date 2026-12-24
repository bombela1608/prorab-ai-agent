// Prepares the company of e2e/portal.spec.ts with the code of the app (see roles-company.ts for why it runs in tsx): an
// owner, whose session it prints for the staff pages, and two customers with an email, who may sign in to the portal of
// the company (PILOT-B7). The portal pages come
// with PILOT-F6, and a production server takes only the stored operations of its pages, so the spec checks the result
// in the tables through the commands below.
// `sessions <slug> <email>` prints the open sessions of the customer login of the address in the company.
// `customer <slug> <email>` prints the name of the customer of that login, or null without a login.
// Prints JSON on its last line.

process.loadEnvFile(".env.local");
process.env.MOCK_API = "0";
process.env.LOG_LEVEL = "error";

/** The subject of a customer's session in user_session, as SUBJECT in src/modules/portal/sessions.ts. */
export const CUSTOMER_LOGIN = "customer_account";

const CUSTOMER = "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }";

async function main() {
  const { createDatabase } = await import("@/platform/db");
  const { createLogin, createStaffCompany, staff } = await import("../../test/staff");
  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);
  const [command, slug, email] = process.argv.slice(2);

  if (command === "sessions" || command === "customer") {
    const tenant = await owner.tenant.findUniqueOrThrow({ where: { slug }, select: { id: true } });
    const account = await owner.customerAccount.findFirst({ where: { tenantId: tenant.id, email }, select: { id: true, customer: { select: { displayName: true } } } });
    if (command === "customer") console.log(JSON.stringify({ name: account?.customer.displayName ?? null }));
    else {
      const open = account ? await owner.userSession.count({ where: { tenantId: tenant.id, subjectType: CUSTOMER_LOGIN, subjectId: account.id, endedAt: null } }) : 0;
      console.log(JSON.stringify({ open }));
    }
    await owner.$disconnect();
    process.exit(0);
  }

  const stamp = `${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36)}`;
  const login = await createLogin(owner, "Pia Portal");
  const company = await createStaffCompany(owner, login);
  const customer = async (name: string, email: string) => {
    const saved = await staff(company.slug, login.cookie, CUSTOMER, { input: { kind: "PERSON", displayName: name, contacts: [{ kind: "EMAIL", value: email, isPrimary: true }] } });
    if (saved.errors || saved.data!.customerSave.errors.length > 0) throw new Error(JSON.stringify(saved));
    return { name, email };
  };
  console.log(
    JSON.stringify({
      slug: company.slug,
      company: `Company ${company.slug}`,
      cookie: login.cookie,
      customer: await customer(`Kit Known ${stamp}`, `kit-${stamp}@company.example`),
      coded: await customer(`Cody Code ${stamp}`, `cody-${stamp}@company.example`),
    }),
  );
  await owner.$disconnect();
  process.exit(0);
}

void main();
