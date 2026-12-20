import { expect, test, type Locator } from "@playwright/test";
import { reactStarted, scrollsSideways, signIn } from "./helpers";

// The walk of the owner through the MVP at phone width and on a desktop, with the mock API (issue on the MVP walk).
// The faults of this kind came from the owner's passes on production: a label that repeats the heading over it, a
// field left blank, a choice shown as a dash.

const PHONE = { width: 390, height: 844 };

/** How many elements show the text on the screen. A text for screen readers only (sr-only) is 1 px wide and counts not. */
async function shownTimes(within: Locator, text: string) {
  const boxes = await within.getByText(text, { exact: true }).evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().width));
  return boxes.filter((width) => width > 1).length;
}

test("the customer of a new order is named once, by its heading", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/orders/new");
  const customer = page.getByRole("region", { name: "Customer" });
  await expect(customer.getByRole("heading", { name: "Customer" })).toBeVisible();
  await expect.poll(() => shownTimes(customer, "Customer")).toBe(1);
  // The field keeps its name for screen readers.
  await customer.getByRole("combobox", { name: "Customer" }).fill("Jane");
  await customer.getByRole("option", { name: /Jane Stone/ }).first().click();
  await expect.poll(() => shownTimes(customer, "Customer")).toBe(1);
  await expect(customer.getByRole("button", { name: "Change Customer" })).toBeVisible();
});

test("an invoice names its order once", async ({ page }) => {
  // The view of all invoices: another test may pay INV-6, which then leaves the overdue view.
  await signIn(page, "Owner", "/t/alpha/invoices?view=all");
  await page.getByRole("row", { name: /INV-6 / }).first().getByRole("button").first().click();
  await expect(page.getByRole("heading", { name: "Invoice INV-6", level: 1 })).toBeVisible();
  const order = page.locator("dt").filter({ hasText: /^Order$/ }).locator("xpath=following-sibling::dd").first();
  await expect(order.getByRole("link", { name: /^SO-\d+$/ })).toBeVisible();
  await expect(page.getByText(/Open order SO-/)).toHaveCount(0);
});

test("the customer beside a conversation is named once", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/inbox/01960000-0000-7000-8000-00000000c001");
  const panel = page.getByRole("complementary", { name: "Customer" });
  await expect(panel.getByRole("link", { name: "Jane Stone" })).toBeVisible();
  await expect(panel.getByText("Customer", { exact: true })).toHaveCount(1);
  await expect(panel.locator("dt").first()).toHaveText("Name");
});

test("a new invoice for a customer says what to choose, not a dash", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/invoices/new");
  const section = page.getByRole("region", { name: "For a customer" });
  await expect(section.getByRole("combobox", { name: "Customer" })).toHaveAttribute("placeholder", "Search name, phone or email");
  await expect(section.getByLabel("Add line").locator("option").first()).toHaveText("Choose a service");
});

test("the pages of the MVP fit a phone without scrolling sideways", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(PHONE);
  await signIn(page, "Owner", "/t/alpha");
  for (const path of [
    "/t/alpha",
    "/t/alpha/inbox",
    "/t/alpha/customers",
    "/t/alpha/orders",
    "/t/alpha/orders/new",
    "/t/alpha/calendar",
    "/t/alpha/invoices",
    "/t/alpha/invoices/new",
    "/t/alpha/payments",
    "/t/alpha/services",
    "/t/alpha/services/new",
    "/t/alpha/team/employees",
    "/t/alpha/team/members",
    "/t/alpha/settings/locations",
    "/account/me",
  ]) {
    await page.goto(path);
    await reactStarted(page);
    expect(await scrollsSideways(page), path).toBe(false);
  }
});
