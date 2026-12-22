import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F4, the list of quotes (#419), with the mock API (MOCK_API=1). The example quotes of alpha are in src/mocks/quotes.ts.
// Quotes start from a customer: the button New quote on its page.

// The tests change the same example quotes of alpha, so they run one after the other.
test.describe.configure({ mode: "serial" });

const table = (page: Page) => page.getByRole("table");
const row = (page: Page, text: string | RegExp) => table(page).getByRole("row").filter({ hasText: text });
const tab = (page: Page, name: RegExp) => page.getByRole("navigation", { name: "Views of the quotes" }).getByRole("link", { name });

test("the list opens with the quotes to approve, and each view shows its quotes with the days left", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/quotes");
  await expect(page.getByRole("heading", { name: "Quotes", level: 1 })).toBeVisible();
  await expect(tab(page, /^To approve/)).toHaveAttribute("aria-current", "page");
  await expect(tab(page, /^To approve/)).toContainText(/\d/);
  await expect(row(page, "Q-1004")).toContainText("To approve");
  await expectNoAxeErrors(page);

  await tab(page, /^Open/).click();
  await expect(row(page, "Q-1002")).toContainText(/· 5 days left/);
  await expect(row(page, "Q-1003")).toContainText(/· last day today/);
  await expect(row(page, "Q-1008 (revision 2)")).toContainText("Sent");
  await expect(row(page, "Q-1001")).toContainText("Draft");
  await expect(row(page, "Q-1005")).toHaveCount(0);

  await tab(page, /^Ended/).click();
  for (const status of ["Declined", "Expired", "Replaced", "Withdrawn"]) await expect(row(page, status).first()).toBeVisible();
  await expect(row(page, "Q-1008")).not.toContainText("days left");
});

test("a company without quotes sees what each view is for", async ({ page }) => {
  await signIn(page, "Owner", "/t/beta/quotes?view=accepted");
  await expect(page.getByText("No quotes here")).toBeVisible();
  await expect(page.getByText("Quotes the customer accepted show here, each with its order.")).toBeVisible();
});

/** Opens the draft Q-1001 from the list. */
async function openDraft(page: Page) {
  await signIn(page, "Owner", "/t/alpha/quotes?view=open");
  await row(page, "Q-1001").getByRole("button").first().click();
  await expect(page.getByRole("heading", { name: "Quote Q-1001", level: 1 })).toBeVisible();
}

/** A draft saves a second after a change; a slow mock answers within this. */
const SAVED_MS = 15_000;

/**
 * The next save of a draft that the server takes, from this window. A save refused because the other window changed
 * the draft does not count, and neither does the "Saved" line of an earlier save, which stays on the page.
 */
function saved(page: Page) {
  return page.waitForResponse(async (response) => {
    const request = response.request();
    if (request.method() !== "POST" || (request.postDataJSON() as { operationName?: string } | null)?.operationName !== "QuoteSave") return false;
    const answer = (await response.json().catch(() => null)) as { data?: { quoteSave?: { errors: unknown[] } } } | null;
    return answer?.data?.quoteSave?.errors.length === 0;
  }, { timeout: SAVED_MS });
}

test("a draft saves itself a second after a change, with live totals, and keeps it after a reload", async ({ page }) => {
  await openDraft(page);
  const total = page.getByRole("definition").last();
  const before = await total.textContent();
  // The mock keeps the draft between tries and tests, so the new quantity differs from the one there now.
  const quantity = String(Number(await page.getByLabel("Qty").first().inputValue()) + 1);
  const save = saved(page);
  await page.getByLabel("Qty").first().fill(quantity);
  await expect(total).not.toHaveText(before ?? "");
  await save;
  await expect(page.getByRole("status").filter({ hasText: /^Saved / })).toBeVisible();
  await expectNoAxeErrors(page);
  await page.reload();
  await expect(page.getByLabel("Qty").first()).toHaveValue(quantity);
});

test("two windows with one draft do not overwrite each other without a question", async ({ page, context }) => {
  await openDraft(page);
  // The mock keeps the draft between tries and tests, so every value differs from what is there now.
  const start = Number(await page.getByLabel("Qty").first().inputValue());
  const [refused, theirs, mine] = [start + 1, start + 2, start + 3].map(String);
  const message = `Price holds for a month (${Date.now().toString(36)}).`;
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.getByLabel("Message to the customer")).toBeVisible();

  let save = saved(page);
  await page.getByLabel("Message to the customer").fill(message);
  await save;

  await other.getByLabel("Qty").first().fill(refused);
  const question = other.getByRole("alert").filter({ hasText: "This draft was changed in another window." });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Use the other version" }).click();
  await expect(other.getByLabel("Message to the customer")).toHaveValue(message);
  await expect(question).toBeHidden();

  save = saved(other);
  await other.getByLabel("Qty").first().fill(theirs);
  await save;
  await page.getByLabel("Qty").first().fill(mine);
  const asked = page.getByRole("alert").filter({ hasText: "This draft was changed in another window." });
  save = saved(page);
  await asked.getByRole("button", { name: "Keep mine" }).click();
  await save;
  await other.reload();
  await expect(other.getByLabel("Qty").first()).toHaveValue(mine);
  await expect(other.getByLabel("Message to the customer")).toHaveValue(message);
});

/** Starts a quote from the first customer of alpha with one service at the given price, and waits until it is saved. */
async function startQuote(page: Page, role: string, price?: string) {
  await signIn(page, role, "/t/alpha/customers");
  // A table on a computer, a list on a phone: the name opens the customer in both.
  await page.getByRole("main").getByRole("button", { name: "Jane Stone", exact: true }).first().click();
  await page.getByRole("link", { name: "New quote" }).click();
  await expect(page.getByRole("heading", { name: /^New quote for / })).toBeVisible();
  await page.getByLabel("Service 1", { exact: true }).selectOption({ index: 1 });
  if (price) await page.getByLabel("Price").first().fill(price);
  // The first save creates the draft, and the page moves to its address.
  await expect(page).toHaveURL(/\/t\/alpha\/quotes\/[^/n][^/]*$/);
  await expect(page.getByRole("button", { name: "Review and send" })).toBeEnabled();
}

test("a quote starts from a customer, is reviewed as the customer gets it, sent, and changed by a new revision", async ({ page }) => {
  await startQuote(page, "Owner");
  const heading = page.getByRole("heading", { level: 1 });
  const number = /Quote (Q-\d+)/.exec((await heading.textContent()) ?? "")?.[1] ?? "";
  await page.getByRole("button", { name: "Review and send" }).click();
  const preview = page.getByRole("article");
  await expect(preview).toContainText("Valid until");
  await expect(preview).toContainText("No address. The customer gets the quote by its link.");
  await expectNoAxeErrors(page);
  await page.getByRole("button", { name: /^Send to / }).click();

  await expect(page.getByText(`Quote ${number} is sent.`)).toBeVisible();
  await expect(heading.locator("..").getByText("Sent", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Qty")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "History" }).or(page.locator("section", { has: page.getByRole("heading", { name: "History" }) }))).toContainText("Sent");

  await page.getByRole("button", { name: "Change" }).click();
  await expect(page.getByRole("heading", { name: `Quote ${number}, revision 2`, level: 1 })).toBeVisible();
  const revisions = page.getByRole("navigation", { name: "Revisions" });
  await expect(revisions.getByRole("listitem").first()).toContainText("Replaced");
  await expect(revisions.getByRole("link", { name: "Revision 2" })).toHaveAttribute("aria-current", "page");
  // What the customer sees at the link of the replaced revision.
  await expect(revisions.getByRole("listitem").first().getByRole("link", { name: /^As the customer sees it/ })).toHaveAttribute("href", /\/q\/.+/);
  await expect(page.getByLabel("Qty").first()).toBeVisible();
});

test("a quote of operations below the price list waits for an approval, and can be withdrawn", async ({ page }) => {
  await startQuote(page, "Operations", "1.00");
  await page.getByRole("button", { name: "Review and send" }).click();
  await page.getByRole("button", { name: /^Send to / }).click();
  await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("To approve", { exact: true })).toBeVisible();
  await expect(page.getByText(/waits for approval\. An owner or admin/).first()).toBeVisible();

  await page.getByRole("button", { name: "Withdraw" }).click();
  await page.getByLabel("Reason (optional)").fill("The customer chose another offer.");
  await page.getByRole("button", { name: "Withdraw the quote" }).click();
  await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("Withdrawn", { exact: true })).toBeVisible();
});

// PILOT-F4.6 (#425): the way on from a quote, at the width of a computer and of a phone.
for (const width of [1280, 390]) {
  test.describe(`the way on, at ${width} px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("a quote starts from a lead of a customer, sending it moves the lead to Quoted, and its link can be copied", async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await signIn(page, "Owner", "/t/alpha/leads");
      await page.getByRole("link", { name: "Rachel Cole", exact: true }).first().click();
      await page.getByRole("link", { name: "New quote" }).click();
      await expect(page.getByRole("heading", { name: "New quote for Rachel Cole" })).toBeVisible();
      await page.getByLabel("Service 1", { exact: true }).selectOption({ index: 1 });
      await expect(page).toHaveURL(/\/t\/alpha\/quotes\/[^/n][^/]*$/);
      await expect(page.getByText("From the lead")).toContainText("Rachel Cole");
      await page.getByRole("button", { name: "Review and send" }).click();
      await page.getByRole("button", { name: /^Send to / }).click();

      const link = page.getByRole("textbox", { name: "Link for the customer" });
      await expect(link).toHaveValue(/\/q\/.+/);
      await page.getByRole("button", { name: "Copy link" }).click();
      await expect(page.getByText("Link copied.")).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await link.inputValue());
      await expectNoAxeErrors(page);

      await page.getByRole("link", { name: "Rachel Cole", exact: true }).click();
      await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("Quoted", { exact: true })).toBeVisible();
    });

    test("an accepted quote leads to its order, and Plan visit opens planning there", async ({ page }) => {
      await signIn(page, "Owner", "/t/alpha/quotes?view=accepted");
      // A table on a computer, a list on a phone: the number opens the quote in both.
      await page.getByRole("main").getByRole("button", { name: /^Q-\d+$/ }).first().click();
      await expect(page.getByText(/^The customer accepted\. Order SO-\d+ was made\.$/)).toBeVisible();
      await expectNoAxeErrors(page);
      await page.getByRole("link", { name: "Plan visit" }).click();
      await expect(page.getByRole("dialog", { name: /^Plan visit for order SO-\d+$/ })).toBeVisible();
      // The address forgets the request, so a reload shows the order without the dialog.
      await expect(page).toHaveURL(/\/t\/alpha\/orders\/[^/?]+$/);
      await page.reload();
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });
  });
}

// PILOT-F4.3 (#421): the approval of a quote and an acceptance by phone, at the width of a computer and of a phone.
for (const width of [1280, 390]) {
  test.describe(`approval and phone, at ${width} px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("a quote that waits names who approves it; sent back with a comment, the author reads it, and once approved it is sent", async ({ page }) => {
      await startQuote(page, "Operations", "1.00");
      const address = page.url();
      await page.getByRole("button", { name: "Review and send" }).click();
      await page.getByRole("button", { name: /^Send to / }).click();
      await expect(page.getByText(/^Quote Q-\d+ waits for approval by Sam Ortiz before it goes to the customer\.$/)).toBeVisible();
      await expectNoAxeErrors(page);

      await signIn(page, "Admin", new URL(address).pathname);
      await page.getByRole("button", { name: "Send back" }).click();
      const back = page.getByRole("form", { name: "What should change?" });
      await back.getByRole("button", { name: "Send back to the author" }).click();
      await expect(back.getByText("Fill this in.")).toBeVisible();
      await back.getByRole("textbox", { name: "What should change?" }).fill("Keep the discount within 10%.");
      await expectNoAxeErrors(page);
      await back.getByRole("button", { name: "Send back to the author" }).click();
      await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("Draft", { exact: true })).toBeVisible();

      await signIn(page, "Operations", new URL(address).pathname);
      await expect(page.getByText(/sent the quote back$/)).toBeVisible();
      await expect(page.getByText("Keep the discount within 10%.")).toBeVisible();
      await page.getByRole("button", { name: "Review and send" }).click();
      await page.getByRole("button", { name: /^Send to / }).click();
      // The author does not approve their own quote, though operations may approve others.
      await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("To approve", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Withdraw" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Approve and send" })).toHaveCount(0);

      await signIn(page, "Admin", new URL(address).pathname);
      await page.getByRole("button", { name: "Approve and send" }).click();
      await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("Sent", { exact: true })).toBeVisible();
    });

    test("an acceptance by phone is recorded with a note", async ({ page }) => {
      await startQuote(page, "Owner");
      await page.getByRole("button", { name: "Review and send" }).click();
      await page.getByRole("button", { name: /^Send to / }).click();
      await page.getByRole("button", { name: "Accepted by phone" }).click();
      const form = page.getByRole("form", { name: "How did the customer agree?" });
      await form.getByRole("button", { name: "Record the acceptance" }).click();
      await expect(form.getByText("Fill this in.")).toBeVisible();
      await form.getByRole("textbox", { name: "How did the customer agree?" }).fill("Called on Monday, agreed to the total.");
      await expectNoAxeErrors(page);
      await form.getByRole("button", { name: "Record the acceptance" }).click();
      await expect(page.getByRole("heading", { level: 1 }).locator("..").getByText("Accepted", { exact: true })).toBeVisible();
      await expect(page.getByRole("definition").filter({ hasText: "Recorded by the company" })).toBeVisible();
      await expect(page.getByRole("definition").filter({ hasText: "Called on Monday, agreed to the total." })).toBeVisible();
    });
  });
}
