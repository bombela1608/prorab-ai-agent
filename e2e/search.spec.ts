import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F9, part search: the search in the top bar, with the mock API (MOCK_API=1).

test("from any page, a customer is found by the last 4 digits of the phone and opened with the keyboard alone", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/team/employees");
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Search" });
  const field = dialog.getByRole("combobox", { name: "Find a customer, order, invoice or page" });
  await expect(field).toBeFocused();
  await page.keyboard.type("0133");
  await expect(dialog.getByRole("group", { name: "Customers" }).getByRole("option", { name: /^Jane Stone/ })).toBeVisible();
  await expectNoAxeErrors(page);
  // The customer is the first line, so Enter opens it.
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/t\/alpha\/customers\/[^/]+$/);
  await expect(page.getByRole("heading", { name: "Jane Stone", level: 1 })).toBeVisible();

  // The customer is now the first of the records last opened on this device.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("group", { name: "Last opened" }).getByRole("option").first()).toContainText("Jane Stone");
});

test("the search finds pages by name and says when nothing matches", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha");
  await page.getByRole("button", { name: "Search" }).click();
  const dialog = page.getByRole("dialog", { name: "Search" });
  await dialog.getByRole("combobox").fill("invoi");
  await expect(dialog.getByRole("group", { name: "Pages" }).getByRole("option", { name: "Invoices" })).toBeVisible();
  await dialog.getByRole("combobox").fill("zzqx");
  await expect(dialog.getByText("Nothing found for “zzqx”")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("a quote is found by its number and opens on its page (PILOT-B10)", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Q-1008");
  const quotes = page.getByRole("dialog", { name: "Search" }).getByRole("group", { name: "Quotes" });
  // Its first revision was replaced: the number is one line.
  await expect(quotes.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/t\/alpha\/quotes\/[^/]+$/);
  await expect(page.getByRole("heading", { name: /Q-1008/, level: 1 })).toBeVisible();
});

test("the records last opened are deleted at sign-out", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("INV-1");
  await expect(page.getByRole("option", { name: /^INV-1/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/t\/alpha\/invoices\/[^/]+$/);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("prorab.search.recent.")))).toHaveLength(1);

  await page.getByRole("button", { name: /^Menu of/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/sign-in/);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("prorab.search.recent.")))).toEqual([]);
});
