// Prepares the company of e2e/inbox-live.spec.ts with the code of the app (see roles-company.ts for why it runs in tsx):
// an owner and an admin with sessions, the widget of the company, and a visitor whose conversation waits for a person.
// `message <token> <text>` instead sends one more message of that visitor, through the widget paths of PILOT-B1.
// Prints JSON on its last line.

process.loadEnvFile(".env.local");
process.env.MOCK_API = "0";
process.env.LOG_LEVEL = "error";

const WIDGET_SAVE = "mutation($input: WidgetInput!) { widgetSave(input: $input) { channelAccount { publicKey } errors { code reason } } }";

/** A request to a path of the widget, on its host, as the chat of a website sends it. */
async function widgetRequest(path: string, body: unknown, token?: string): Promise<Request> {
  const { widgetHost } = await import("@/modules/conversations/widget");
  const { config } = await import("@/platform/config");
  const url = `${new URL(config().APP_URL).protocol}//${widgetHost()}${path}`;
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", host: widgetHost(), "x-forwarded-for": "198.51.100.7", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

async function say(token: string, text: string) {
  const { sendWidgetMessage } = await import("@/modules/conversations/widget");
  const answer = await sendWidgetMessage(await widgetRequest("/widget/messages", { client_id: crypto.randomUUID(), body: text }, token));
  if (!answer.ok) throw new Error(`The visitor message was refused: ${answer.status} ${await answer.text()}`);
  return (await answer.json()) as { id: string };
}

async function main() {
  const [command, token, ...words] = process.argv.slice(2);
  if (command === "message") {
    const sent = await say(token, words.join(" "));
    console.log(JSON.stringify(sent));
    process.exit(0);
  }

  const { createDatabase } = await import("@/platform/db");
  const { addMember, createLogin, createStaffCompany, staff } = await import("../../test/staff");
  const { startWidgetSession } = await import("@/modules/conversations/widget");
  const owner = createDatabase(process.env.MIGRATION_DATABASE_URL!);

  const office = await createLogin(owner, "Olga Owner");
  const company = await createStaffCompany(owner, office);
  const colleague = await createLogin(owner, "Adam Admin");
  await addMember(owner, company.id, colleague, "admin");
  const saved = await staff(company.slug, office.cookie, WIDGET_SAVE, { input: { name: "Website", allowedOrigins: [] } });
  if (saved.errors || saved.data!.widgetSave.errors.length > 0) throw new Error(JSON.stringify(saved));
  const key = saved.data!.widgetSave.channelAccount.publicKey as string;

  const session = await startWidgetSession(await widgetRequest("/widget/sessions", { public_key: key }));
  if (!session.ok) throw new Error(`No visitor session: ${session.status} ${await session.text()}`);
  const { session_token: visitorToken } = (await session.json()) as { session_token: string };
  const first = await say(visitorToken, "Can someone call me back?");
  const { conversationId } = await owner.message.findUniqueOrThrow({ where: { id: first.id }, select: { conversationId: true } });

  console.log(JSON.stringify({ slug: company.slug, owner: office.cookie, colleague: colleague.cookie, visitorToken, conversationId }));
  await owner.$disconnect();
  process.exit(0);
}

void main();
