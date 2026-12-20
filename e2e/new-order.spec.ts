import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// MVP-F6, part new order: one page with customer, address, services and time, with the mock API.

const unique = (name: string) => `${name} ${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const phone = () => `415 55${Math.floor(Math.random() * 10)} ${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}`;

async function chooseCustomer(page: Page, text: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: "Customer" }).fill(text);
  await page.getByRole("option", { name: option }).first().click();
}

/** Creates a customer in place from the picker and returns to the order. */
async function newCustomer(page: Page, name: string) {
  await page.getByRole("combobox", { name: "Customer" }).fill(name);
  await page.getByRole("option", { name: `New customer “${name}”` }).click();
  const drawer = page.getByRole("dialog", { name: "New customer" });
  await expect(drawer.getByLabel("Name", { exact: true })).toHaveValue(name);
  await drawer.getByLabel("Phone").fill(phone());
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByText(name).first()).toBeVisible();
}

async function chooseService(page: Page, name: string) {
  await page.getByLabel("Service 1", { exact: true }).selectOption({ label: name });
}

test("an order with a held time is created and confirmed, with the total from pricing", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/orders");
  await page.getByRole("link", { name: "New order" }).click();
  await expect(page.getByRole("heading", { name: "New order", level: 1 })).toBeVisible();
  await chooseCustomer(page, "Jane", /Jane Stone/);
  await chooseService(page, "Drain cleaning");
  // 140.00 and 8.875% tax: 12.43.
  await expect(page.getByText("$152.43")).toBeVisible();
  await expectNoAxeErrors(page);
  const times = page.getByRole("group", { name: "Free times" }).getByRole("button");
  await times.first().click();
  await expect(page.getByText(/Held for you: .+ min left\./)).toBeVisible();
  await page.getByRole("button", { name: "Create and confirm" }).click();
  await page.waitForURL(/\/orders\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("status").getByText(/Order SO-\d+ is confirmed\./)).toBeVisible();
  await expect(page.locator("main").getByText("Confirmed", { exact: true }).first()).toBeVisible();
  await expect(page.locator("main").getByText("Scheduled").first()).toBeVisible();
});

test("a discount above the price of its line says so on the line (#250)", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/orders/new");
  await chooseCustomer(page, "Jane", /Jane Stone/);
  await chooseService(page, "Drain cleaning");
  await expect(page.getByText("$152.43")).toBeVisible();
  // Drain cleaning costs $140.00.
  await page.getByLabel("Discount").first().fill("200");
  await expect(page.getByText("The discount is more than the price of the line.")).toBeVisible();
});

test("a new customer is made without leaving the page, and an order without a time waits for its visit (#237)", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/orders/new");
  const name = unique("Zoe");
  await newCustomer(page, name);
  await chooseService(page, "Camera check");
  await page.getByLabel("Without a time").check();
  await expect(page.getByText("It waits until someone plans its visit.", { exact: false })).toBeVisible();
  // Issue #236: the optional name of the job goes into the heading of the order.
  await page.getByLabel(/^Job name/).fill("Garage camera check");
  await page.getByRole("button", { name: "Create order" }).click();
  await page.waitForURL(/\/orders\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: /^Order SO-\d+: Garage camera check$/, level: 1 })).toBeVisible();
  await expect(page.getByRole("status").getByText(/Order SO-\d+ is saved\. It waits until someone plans its visit\./)).toBeVisible();
  await expect(page.locator("main").getByText("Requested", { exact: true }).first()).toBeVisible();
});

// MVP-F6, done when 2.
test("if confirming fails after the order was created, trying again creates no second order", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/orders/new");
  const name = unique("Retry");
  await newCustomer(page, name);
  await chooseService(page, "Drain cleaning");
  await page.getByRole("group", { name: "Free times" }).getByRole("button").first().click();
  await expect(page.getByText(/Held for you/)).toBeVisible();
  let failed = false;
  await page.route("**/t/alpha/graphql", async (route) => {
    // Changes go by the hash of their operation, with its name.
    const body = route.request().postDataJSON() as { operationName?: string } | null;
    if (!failed && body?.operationName === "OrderConfirm") {
      failed = true;
      return route.abort("connectionfailed");
    }
    return route.continue();
  });
  await page.getByRole("button", { name: "Create and confirm" }).click();
  await expect(page.getByText(/Order SO-\d+ is saved as requested\./)).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await page.waitForURL(/\/orders\/[0-9a-f-]{36}$/);
  await expect(page.locator("main").getByText("Confirmed", { exact: true }).first()).toBeVisible();
  await page.goto(`/t/alpha/orders?view=all&search=${encodeURIComponent(name)}`);
  await expect(page.getByRole("row", { name: new RegExp(name) })).toHaveCount(1);
});

// #154 item 3: after the hold was attached, a new time moved it with the old version and no order, which detached the
// visit, and trying again confirmed an order without its visit.
test("another time chosen after confirming failed keeps the visit on the order", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/orders/new");
  await newCustomer(page, unique("Moved"));
  await chooseService(page, "Drain cleaning");
  const times = page.getByRole("group", { name: "Free times" }).getByRole("button");
  await times.first().click();
  await expect(page.getByText(/Held for you/)).toBeVisible();
  let failed = false;
  await page.route("**/t/alpha/graphql", async (route) => {
    const body = route.request().postDataJSON() as { operationName?: string } | null;
    if (!failed && body?.operationName === "OrderConfirm") {
      failed = true;
      return route.abort("connectionfailed");
    }
    return route.continue();
  });
  await page.getByRole("button", { name: "Create and confirm" }).click();
  await expect(page.getByText(/Order SO-\d+ is saved as requested\./)).toBeVisible();
  const second = times.nth(1);
  await second.click();
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Try again" }).click();
  await page.waitForURL(/\/orders\/[0-9a-f-]{36}$/);
  await expect(page.locator("main").getByText("Confirmed", { exact: true }).first()).toBeVisible();
  await expect(page.locator("main").getByText("Scheduled").first()).toBeVisible();
});

test("an order from a lead shows its need and makes the customer from the lead", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/leads");
  await page.getByRole("link", { name: "Maria Perez", exact: true }).click();
  await page.getByRole("link", { name: "Create order" }).click();
  await page.waitForURL(/\/orders\/new\?lead=/);
  await expect(page.getByText("The lead needs: Leaking pipe under the kitchen sink")).toBeVisible();
  await page.getByRole("button", { name: "Create customer from the lead" }).click();
  const drawer = page.getByRole("dialog", { name: "New customer" });
  await expect(drawer.getByLabel("Name", { exact: true })).toHaveValue("Maria Perez");
  await expect(drawer.getByLabel("Phone")).toHaveValue("+14155550101");
});

test("a specialist creates an order that waits for the office to plan the visit", async ({ page }) => {
  await signIn(page, "Specialist", "/t/alpha/orders/new");
  await expect(page.getByText("The office plans the visit. The order waits for it.")).toBeVisible();
  await expect(page.getByRole("group", { name: "Free times" })).toHaveCount(0);
});
