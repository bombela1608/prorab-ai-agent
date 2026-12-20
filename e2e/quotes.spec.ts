import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F4, the list of quotes (#419), with the mock API (MOCK_API=1). The example quotes of alpha are in src/mocks/quotes.ts.
// The entry of the menu stays off until the editor (PILOT-F4.2), so the tests open the address.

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
