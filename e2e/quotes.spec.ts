import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F4, the list of quotes (#419), with the mock API (MOCK_API=1). The example quotes of alpha are in src/mocks/quotes.ts.
// The entry of the menu stays off until a quote can be started from a customer or a lead, so the tests open the address.

const table = (page: Page) => page.getByRole("table");
const row = (page: Page, text: string | RegExp) => table(page).getByRole("row").filter({ hasText: text });
const tab = (page: Page, name: RegExp) => page.getByRole("navigation", { name: "Views of the quotes" }).getByRole("link", { name });

test("the list opens with the quotes to approve, and each view shows its quotes with the days left", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/quotes");
  await expect(page.getByRole("heading", { name: "Quotes", level: 1 })).toBeVisible();
  await expect(tab(page, /^To approve/)).toHaveAttribute("aria-current", "page");
  await expect(tab(page, /^To approve/)).toContainText("1");
  await expect(row(page, "Q-1004")).toContainText("To approve");
  await expectNoAxeErrors(page);

  await tab(page, /^Open/).click();
  await expect(row(page, "Q-1002")).toContainText(/· 5 days left/);
  await expect(row(page, "Q-1003")).toContainText(/· last day today/);
  await expect(row(page, "Q-1008 (revision 2)")).toContainText("Sent");
  await expect(row(page, "Q-1001")).toContainText("Draft");
  await expect(row(page, "Q-1005")).toHaveCount(0);

  await tab(page, /^Ended/).click();
  for (const status of ["Declined", "Expired", "Replaced", "Withdrawn"]) await expect(row(page, status)).toHaveCount(1);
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
