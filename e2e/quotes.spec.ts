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

test("a draft saves itself a second after a change, with live totals, and keeps it after a reload", async ({ page }) => {
  await openDraft(page);
  const total = page.getByRole("definition").last();
  const before = await total.textContent();
  await page.getByLabel("Qty").first().fill("3");
  await expect(total).not.toHaveText(before ?? "");
  await expect(page.getByRole("status").filter({ hasText: /^Saved / })).toBeVisible();
  await expectNoAxeErrors(page);
  await page.reload();
  await expect(page.getByLabel("Qty").first()).toHaveValue("3");
});

test("two windows with one draft do not overwrite each other without a question", async ({ page, context }) => {
  await openDraft(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.getByLabel("Message to the customer")).toBeVisible();

  await page.getByLabel("Message to the customer").fill("Price holds for a month.");
  await expect(page.getByRole("status").filter({ hasText: /^Saved / })).toBeVisible();

  await other.getByLabel("Qty").first().fill("5");
  const question = other.getByRole("alert").filter({ hasText: "This draft was changed in another window." });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Use the other version" }).click();
  await expect(other.getByLabel("Message to the customer")).toHaveValue("Price holds for a month.");
  await expect(question).toBeHidden();

  await other.getByLabel("Qty").first().fill("4");
  await expect(other.getByRole("status").filter({ hasText: /^Saved / })).toBeVisible();
  await page.getByLabel("Qty").first().fill("6");
  const mine = page.getByRole("alert").filter({ hasText: "This draft was changed in another window." });
  await mine.getByRole("button", { name: "Keep mine" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Saved / })).toBeVisible();
  await other.reload();
  await expect(other.getByLabel("Qty").first()).toHaveValue("6");
});

/** Starts a quote from the first customer of alpha with one service at the given price, and waits until it is saved. */
async function startQuote(page: Page, role: string, price?: string) {
  await signIn(page, role, "/t/alpha/customers");
  await page.getByRole("table").getByRole("row").nth(1).getByRole("button").first().click();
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
