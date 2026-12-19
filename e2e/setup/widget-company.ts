// Prepares the company of e2e/widget.spec.ts with the code of the app (see roles-company.ts for why it runs in tsx): an
// owner and a widget that only the test website http://localhost:4173 may show. No page of the pilot saves a widget yet
// (PILOT-F3), and a production server takes only the stored operations of its pages.
// `answer <slug> <cookie> <text>` instead lets the owner take the newest conversation and answer it, as the inbox of
// PILOT-F2 will. `off <slug> <cookie>` saves a second widget for the test website and switches it off, as no page can
// yet. Prints JSON on its last line.

process.loadEnvFile(".env.local");
process.env.MOCK_API = "0";
process.env.LOG_LEVEL = "error";

/** The website of the test, which the spec serves itself. http://localhost is allowed outside production. */
export const TEST_WEBSITE = "http://localhost:4173";

const WIDGET_SAVE = "mutation($input: WidgetInput!) { widgetSave(input: $input) { channelAccount { publicKey } errors { code reason } } }";
const NEWEST = "{ conversations(first: 1) { nodes { id } } }";
const ACCEPT = "mutation($id: ID!) { conversationAccept(id: $id) { errors { code reason } } }";
const SEND = "mutation($id: ID!, $body: String!) { messageSend(conversationId: $id, body: $body) { errors { code reason } } }";

async function main() {
  const { createDatabase } = await import("@/platform/db");
  const { createLogin, createStaffCompany, staff } = await import("../../test/staff");
  const [command, slug, cookie, ...words] = process.argv.slice(2);

  if (command === "answer") {
    const [conversation] = (await staff(slug, cookie, NEWEST)).data!.conversations.nodes as { id: string }[];
    const accepted = await staff(slug, cookie, ACCEPT, { id: conversation.id });
    const sent = await staff(slug, cookie, SEND, { id: conversation.id, body: words.join(" ") });
    console.log(JSON.stringify({ accepted: accepted.data?.conversationAccept.errors, sent: sent.data?.messageSend.errors }));
    process.exit(0);
  }

  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);
  if (command === "off") {
    const made = await staff(slug, cookie, WIDGET_SAVE, { input: { name: "Old website", allowedOrigins: [TEST_WEBSITE] } });
    if (made.errors || made.data!.widgetSave.errors.length > 0) throw new Error(JSON.stringify(made));
    const key = made.data!.widgetSave.channelAccount.publicKey as string;
    await owner.channelAccount.updateMany({ where: { publicKey: key }, data: { active: false } });
    console.log(JSON.stringify({ key }));
    await owner.$disconnect();
    process.exit(0);
  }
  const login = await createLogin(owner, "Ben Owner");
  const company = await createStaffCompany(owner, login);
  const saved = await staff(company.slug, login.cookie, WIDGET_SAVE, { input: { name: "Website", allowedOrigins: [TEST_WEBSITE], greeting: "Hello! How can we help?" } });
  if (saved.errors || saved.data!.widgetSave.errors.length > 0) throw new Error(JSON.stringify(saved));
  console.log(JSON.stringify({ slug: company.slug, cookie: login.cookie, key: saved.data!.widgetSave.channelAccount.publicKey }));
  await owner.$disconnect();
  process.exit(0);
}

void main();
