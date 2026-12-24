import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, reactStarted, signIn } from "./helpers";

// PILOT-F2 with the mock API: the inbox of the example company alpha (src/mocks/conversations.ts). Done when 1 and 2,
// which need two people and the real chat, run in e2e/inbox-live.spec.ts against the real server.

const INBOX = "/t/alpha/inbox";

/** A new conversation of the mock for one test, so tests that change one never meet (src/app/mock/conversations). */
async function fresh(page: Page, kind: "waiting" | "withAi" | "colleague"): Promise<string> {
  const answer = await page.request.post("/mock/conversations", { data: { kind } });
  expect(answer.ok()).toBe(true);
  return ((await answer.json()) as { id: string }).id;
}

/** The number of waiting conversations that the server counts now, as the menu asks for it. */
async function waitingOnServer(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const answer = await fetch("/t/alpha/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "{ conversations(filter: { status: [HUMAN_QUEUED] }, first: 1) { totalCount } }" }),
    });
    return ((await answer.json()) as { data: { conversations: { totalCount: number } } }).data.conversations.totalCount;
  });
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await reactStarted(page);
}

const reply = (page: Page) => page.getByLabel("Reply", { exact: true });
const note = (page: Page) => page.getByLabel("Internal note", { exact: true });
const messages = (page: Page) => page.getByRole("list", { name: "Inbox" });
/**
 * The open conversation, whose heading tells its status. The list beside it updates its row live and shows the same
 * text, such as "Chat · With Dana Brooks" (#271).
 */
const conversation = (page: Page) => page.getByRole("region");

test.beforeEach(async ({ page }) => {
  await signIn(page, "Owner", INBOX);
});

test("opens Waiting first, longest waiting on top, and the menu counts them", async ({ page }) => {
  await expect(page.getByRole("navigation", { name: "Conversations" }).getByRole("link", { name: /Waiting/ })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: /Wants to move the visit to Friday/ }).first()).toBeVisible();
  // The number in the menu is the number of the Waiting tab.
  const tab = await page.getByRole("navigation", { name: "Conversations" }).getByRole("link", { name: /Waiting/ }).innerText();
  const count = tab.replace(/\D/g, "");
  await expect(page.getByRole("navigation", { name: "Main menu" }).getByText(`${count} waiting`)).toBeAttached();
  await expectNoAxeErrors(page);
});

test("Enter sends a reply and takes the waiting conversation; Shift with Enter adds a line", async ({ page }) => {
  await open(page, `${INBOX}/${await fresh(page, "waiting")}`);
  await reply(page).fill("Hi Maria");
  await reply(page).press("Shift+Enter");
  await reply(page).pressSequentially("Friday 14:00 works.");
  await reply(page).press("Enter");
  await expect(messages(page).getByText("Hi Maria\nFriday 14:00 works.")).toBeVisible();
  await expect(reply(page)).toHaveValue("");
  await expect(conversation(page).getByText(/^Chat · With /)).toBeVisible();
});

test("an internal note cannot reach the customer by any key of its field", async ({ page }) => {
  await open(page, `${INBOX}/${await fresh(page, "waiting")}`);
  await note(page).fill("Call her back after 16:00");
  for (const key of ["Enter", "Shift+Enter", "Control+Enter", "Meta+Enter"]) await note(page).press(key);
  await expect(messages(page).getByText("Call her back after 16:00")).toHaveCount(0);
  await page.getByRole("button", { name: "Add note" }).click();
  const added = messages(page).getByRole("listitem").filter({ hasText: "Call her back after 16:00" });
  await expect(added).toContainText("Internal note");
  // The reply field was never touched, so nothing went to the customer.
  await expect(messages(page).getByRole("listitem").filter({ hasText: "You" }).filter({ hasNotText: "Internal note" })).toHaveCount(0);
});

test("writing into a conversation with AI first asks to take over, and the text stays", async ({ page }) => {
  await open(page, `${INBOX}/${await fresh(page, "withAi")}`);
  await reply(page).fill("A person here. Tuesday?");
  await reply(page).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Take over from AI?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(reply(page)).toHaveValue("A person here. Tuesday?");
  await reply(page).press("Enter");
  await dialog.getByRole("button", { name: "Take over and send" }).click();
  await expect(messages(page).getByText("A person here. Tuesday?")).toBeVisible();
});

test("a colleague's conversation closes the field and offers to take over", async ({ page }) => {
  await open(page, `${INBOX}/${await fresh(page, "colleague")}?view=all`);
  await expect(page.getByText("Sam answers this conversation.")).toBeVisible();
  await expect(reply(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Take over from Sam" }).click();
  await expect(reply(page)).toBeVisible();
});

test("returning to AI is closed with its reason while no AI answers", async ({ page }) => {
  await open(page, `${INBOX}/${await fresh(page, "waiting")}`);
  await page.getByRole("button", { name: "Take conversation" }).click();
  const back = page.getByRole("button", { name: "Return to AI" });
  await expect(back).toBeDisabled();
  await expect(page.getByText("AI does not answer for your company now: it is switched off, outside its hours, or above its daily cost.")).toBeAttached();
});

test("works with the keyboard alone: J opens the next, T takes, R resolves", async ({ page }) => {
  await open(page, `${INBOX}?view=all`);
  await page.locator("body").press("j");
  await expect(page).toHaveURL(/\/inbox\/[0-9a-f-]+\?view=all$/);
  await open(page, `${INBOX}/${await fresh(page, "waiting")}`);
  await page.locator("body").press("t");
  await expect(conversation(page).getByText(/^Chat · With /)).toBeVisible();
  await page.locator("body").press("r");
  await expect(conversation(page).getByText("Chat · Resolved")).toBeVisible();
  await expectNoAxeErrors(page);
});

// A minute that turned between the server and the browser failed the hydration of the list, and React made the page
// again: a click made meanwhile was lost (CI run 50980571374, "New customer from this visitor").
test("the list shows the ages of the server, so a browser whose clock is ahead keeps the page", async ({ page }) => {
  await fresh(page, "waiting");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.setSystemTime(Date.now() + 5 * 60_000);
  await open(page, `${INBOX}?view=all`);
  await expect(page.getByText(/waiting \d+ min/).first()).toBeVisible();
  expect(errors.filter((message) => message.includes("Hydration failed"))).toEqual([]);
});

// Issue #109: a change takes the answer of the server into the conversation, its row and the count, without loading
// the page again.
test("resolving updates the row and the count without loading the page again", async ({ page }) => {
  const id = await fresh(page, "waiting");
  await open(page, `${INBOX}/${id}`);
  const tab = page.getByRole("navigation", { name: "Conversations" }).getByRole("link", { name: /Waiting/ });
  let reloads = 0;
  page.on("request", (request) => {
    if (request.headers()["rsc"]) reloads++;
  });
  await page.getByRole("button", { name: "Resolve" }).click();
  await expect(conversation(page).getByText("Chat · Resolved")).toBeVisible();
  await expect(page.locator(`a[href*="/inbox/${id}"]`)).toContainText("Resolved");
  // Other specs add waiting conversations at the same time, so the count is compared with the server, not with the
  // count before (main went red on this, CI run 50657882368).
  await expect.poll(async () => Number((await tab.innerText()).replace(/\D/g, "")) === (await waitingOnServer(page))).toBe(true);
  expect(reloads).toBe(0);
});

test("spam asks first and closes the conversation", async ({ page }) => {
  await open(page, `${INBOX}/${await fresh(page, "withAi")}`);
  await page.getByRole("button", { name: "Spam" }).click();
  const dialog = page.getByRole("dialog", { name: "Mark as spam?" });
  await expect(dialog).toContainText("Later messages of this sender are refused.");
  await dialog.getByRole("button", { name: "Mark as spam" }).click();
  await expect(conversation(page).getByText("Chat · Closed")).toBeVisible();
});

test("the keys of the inbox do nothing while a dialog asks a question", async ({ page }) => {
  const id = await fresh(page, "withAi");
  await open(page, `${INBOX}/${id}?view=all`);
  await page.getByRole("button", { name: "Spam" }).click();
  const dialog = page.getByRole("dialog", { name: "Mark as spam?" });
  await expect(dialog).toBeVisible();
  for (const key of ["j", "t", "r"]) await page.keyboard.press(key);
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/inbox/${id}`));
  await dialog.getByRole("button", { name: "Cancel" }).click();
  // Nothing happened: the conversation can still be marked as spam.
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Spam" })).toBeVisible();
});

test("a visitor without a customer becomes one, filled in from the visitor", async ({ page }) => {
  await open(page, `${INBOX}/${await fresh(page, "colleague")}?view=all`);
  await page.getByRole("button", { name: "New customer from this visitor" }).click();
  await expect(page.getByRole("complementary").getByRole("link", { name: "Owen Brooks" })).toBeVisible();
});

test("New lead opens the form filled in from the visitor, and leaves the board of leads as it is", async ({ page }) => {
  await open(page, `${INBOX}/${await fresh(page, "colleague")}?view=all`);
  await page.getByRole("complementary").getByRole("link", { name: "New lead" }).click();
  const drawer = page.getByRole("dialog", { name: "New lead" });
  await expect(drawer.getByLabel("Name")).toHaveValue("Owen Brooks");
  // The fields of the form never become a filter of the board behind it. The open form hides the board from roles.
  await expect(page.locator("article").filter({ hasText: "Sam Ortiz" })).toBeVisible();
});

test("a lead made from a conversation with a customer belongs to that customer and to the conversation", async ({ page }) => {
  const conversationId = await fresh(page, "colleague");
  await open(page, `${INBOX}/${conversationId}?view=all`);
  await page.getByRole("button", { name: "New customer from this visitor" }).click();
  const customer = page.getByRole("complementary").getByRole("link", { name: "Owen Brooks" });
  await expect(customer).toBeVisible();
  const customerId = (await customer.getAttribute("href"))!.split("/").at(-1)!;
  await page.getByRole("complementary").getByRole("link", { name: "New lead" }).click();
  const drawer = page.getByRole("dialog", { name: "New lead" });
  // The save is answered here, so no lead joins the board that the tests of leads check.
  let sent: Record<string, unknown> | null = null;
  await page.route("**/t/alpha/graphql", (route) => {
    const body = route.request().postDataJSON() as { operationName?: string; variables?: { input?: Record<string, unknown> } } | null;
    if (body?.operationName !== "LeadSave") return route.continue();
    sent = body.variables?.input ?? null;
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ data: { leadSave: { lead: null, errors: [{ code: "VALIDATION", reason: "invalid", message: "Answered by the test.", field: null, details: null }] } } }) });
  });
  await drawer.getByRole("button", { name: "Save" }).click();
  // The conversation then has its lead, and the panel links to it instead of offering a second (#164).
  await expect.poll(() => sent).toMatchObject({ customerId, conversationId });
});

test("the reply text is kept on this device until it is sent", async ({ page }) => {
  const id = await fresh(page, "waiting");
  await open(page, `${INBOX}/${id}`);
  await reply(page).fill("Draft for Maria");
  await open(page, `${INBOX}/${id}`);
  await expect(reply(page)).toHaveValue("Draft for Maria");
});

// PILOT-F7 D7 (#491): "Waiting for you" on the first screen follows the count that the bell shares. Here, because the
// tests of this file count the waiting conversations, and one that adds one elsewhere would change their numbers.
test("the dashboard's Waiting for you shows a new waiting conversation without loading the page again", async ({ page }) => {
  await signIn(page, "Operations", "/t/alpha");
  const badge = page.getByRole("region", { name: "Waiting for you" }).getByText(/^\d+ waiting$/);
  const before = Number((await badge.innerText()).replace(/\D/g, ""));
  await fresh(page, "waiting");
  // The bell looks again when the window gets the focus.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(badge).toHaveText(`${before + 1} waiting`);
});
