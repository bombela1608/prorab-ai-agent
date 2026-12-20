import { expect, test, type Locator, type Page } from "@playwright/test";
import { DANA, fillCompanyAddress, signIn, signInWithPassword } from "./helpers";

// The two flows that the owner times by hand (docs/milestones/mvp/hand-tests.md): MVP-F3 "Done when" 1, the setup in
// 10 minutes, and MVP-F6 "Done when" 3, an order for a new customer in 90 seconds. With the mock API, each flow is done
// as a person does it, and the test counts the clicks and the typed fields. A flow that needs more than today's count
// fails, so new steps do not slowly eat the time of the hand test. When a flow gets shorter, lower its budget.

/** What a person does, counted. A typed field counts once, with the click or Tab that leads into it. */
class Person {
  clicks = 0;
  typed = 0;

  constructor(readonly page: Page) {}

  async click(target: Locator) {
    this.clicks += 1;
    await target.click();
  }

  async type(target: Locator, text: string) {
    this.typed += 1;
    await target.fill(text);
  }

  /** A list: one click opens it and one picks the entry. */
  async choose(target: Locator, label: string) {
    this.clicks += 2;
    await target.selectOption({ label });
  }

  get count() {
    return { clicks: this.clicks, typed: this.typed };
  }
}

/**
 * The counts after #366. The setup: one service with name, duration and price; the tax rate; one employee; close the
 * list. The first step is done when the company is created.
 */
const SETUP_BUDGET = { clicks: 8, typed: 5 };

/**
 * The counts after #366. An order for a new customer at their home: the name, a phone and the address of the
 * customer, one service, the first free time, and save.
 */
const NEW_ORDER_BUDGET = { clicks: 7, typed: 6 };

/** Signs in as Dana and creates a new company, which opens on its start page. Not counted: MVP-F2 is not timed here. */
async function newCompany(page: Page) {
  await page.goto("/account/sign-in");
  await signInWithPassword(page, DANA.email, DANA.password);
  await page.waitForURL((url) => !url.pathname.startsWith("/account/sign-in"));
  await page.goto("/account/companies/new");
  await page.getByLabel("Company name").fill(`Hand Co ${Date.now()}${Math.floor(Math.random() * 1000)}`);
  await expect(page.getByText(/is free\.$/)).toBeVisible();
  await page.getByLabel("Industry").selectOption("service_and_maintenance");
  await fillCompanyAddress(page);
  await page.getByRole("button", { name: "Create company" }).click();
  await page.waitForURL(/\/t\/hand-co-\d+$/);
  await page.waitForLoadState("networkidle");
}

test("MVP-F3: the setup takes no more clicks and typed fields than today", async ({ page }) => {
  test.setTimeout(120_000);
  await newCompany(page);
  const person = new Person(page);
  const steps = page.getByRole("list", { name: "Get started" });

  // 1. Address and opening hours: done already, since the address came with the company and a new company opens
  // Monday to Friday, 09:00 to 17:00. A person whose hours differ spends more clicks here.
  await expect(steps.getByRole("listitem").first()).toHaveText(/Address and opening hours, done/);

  // 2. One service.
  await person.click(page.getByRole("link", { name: "Continue with services" }));
  await person.click(page.getByRole("link", { name: "New service" }).first());
  await person.type(page.getByLabel("Name"), "Window cleaning");
  await person.type(page.getByLabel("Hours"), "1");
  await person.type(page.getByLabel("Price"), "120");
  await person.click(page.getByRole("button", { name: "Save" }));

  // 3. Tax. Saving the service opened it at once (#366).
  await expect(page.getByLabel("Tax rate in percent")).toBeVisible();
  await person.type(page.getByLabel("Tax rate in percent"), "8.875");
  await person.click(page.getByRole("button", { name: "Save" }));

  // 4. One employee besides the owner.
  await person.click(page.getByRole("link", { name: "Continue with the team" }));
  await person.click(page.getByRole("button", { name: "Add employee" }).first());
  await person.type(page.getByLabel("Full name"), "Ivy Long");
  await person.click(page.getByRole("button", { name: "Save" }));
  await expect(page.getByText("Ivy Long is added.")).toBeVisible();
  // The last step is done, so the start page opened at once (#366).

  await expect(steps.getByRole("listitem")).toHaveText([/, done$/, /, done$/, /, done$/, /, done$/]);
  await person.click(page.getByRole("button", { name: "Close the list" }));
  await expect(page.getByRole("heading", { name: /^Today, / })).toBeVisible();

  // With one service, a new order starts with it (#366). Not counted: it is the next flow.
  await page.goto(`${new URL(page.url()).pathname}/orders/new`);
  await expect(page.getByLabel("Service 1", { exact: true }).locator("option:checked")).toHaveText("Window cleaning");

  test.info().annotations.push({ type: "count", description: JSON.stringify(person.count) });
  expect(person.clicks, `clicks of the setup, budget ${SETUP_BUDGET.clicks}`).toBeLessThanOrEqual(SETUP_BUDGET.clicks);
  expect(person.typed, `typed fields of the setup, budget ${SETUP_BUDGET.typed}`).toBeLessThanOrEqual(SETUP_BUDGET.typed);
});

test("MVP-F6: an order for a new customer takes no more clicks and typed fields than today", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/orders");
  const person = new Person(page);
  const name = `Hand ${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

  await person.click(page.getByRole("link", { name: "New order" }));
  // The customer is made in place from the picker.
  await person.type(page.getByRole("combobox", { name: "Customer" }), name);
  await person.click(page.getByRole("option", { name: `New customer “${name}”` }));
  const drawer = page.getByRole("dialog", { name: "New customer" });
  await expect(drawer.getByLabel("Name", { exact: true })).toHaveValue(name);
  await person.type(drawer.getByLabel("Phone"), `415 55${Math.floor(Math.random() * 10)} ${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}`);
  // From a new order, the drawer opens with an empty address row (#366).
  await person.type(drawer.getByLabel("Street and number"), "4 Main St");
  await person.type(drawer.getByLabel("City"), "Oakland");
  await person.type(drawer.getByLabel("State or region"), "CA");
  await person.type(drawer.getByLabel("Postal code"), "94601");
  await person.click(drawer.getByRole("button", { name: "Save" }));
  await expect(drawer).toHaveCount(0);

  // One service, the first free time, and save.
  await person.choose(page.getByLabel("Service 1", { exact: true }), "Drain cleaning");
  await person.click(page.getByRole("group", { name: "Free times" }).getByRole("button").first());
  await expect(page.getByText(/Held for you/)).toBeVisible();
  await person.click(page.getByRole("button", { name: "Create and confirm" }));
  await page.waitForURL(/\/orders\/[0-9a-f-]{36}$/);
  await expect(page.locator("main").getByText("Confirmed", { exact: true }).first()).toBeVisible();

  test.info().annotations.push({ type: "count", description: JSON.stringify(person.count) });
  expect(person.clicks, `clicks of a new order, budget ${NEW_ORDER_BUDGET.clicks}`).toBeLessThanOrEqual(NEW_ORDER_BUDGET.clicks);
  expect(person.typed, `typed fields of a new order, budget ${NEW_ORDER_BUDGET.typed}`).toBeLessThanOrEqual(NEW_ORDER_BUDGET.typed);
});
