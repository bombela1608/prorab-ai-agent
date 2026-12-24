import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { createCompany, signUpAndConfirm, uniqueCompanyName, uniqueEmail } from "./real";

// The release gate: the main flows of an owner on the production build with the strict Content-Security-Policy, the
// real database and the worker. Nothing goes to production unless `--project=integration --grep @release-gate` passes
// on the commit (owner's rule after the release of 2026-12-20, which broke the setup, Save of a location and the
// dashboard on production).

/** The name of the session cookie, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const SESSION_COOKIE = "__Host-session";

/** A page of a login whose session cookie a setup script made. __Host- needs Secure and Path=/, so no `url`. */
async function signedIn(browser: Browser, cookie: string): Promise<Page> {
  const baseURL = test.info().project.use.baseURL!;
  // The office runs with JavaScript, also from a test that reads a page without it.
  const context = await browser.newContext({ baseURL, javaScriptEnabled: true });
  await context.addCookies([{ name: SESSION_COOKIE, value: cookie, domain: new URL(baseURL).hostname, path: "/", secure: true }]);
  return context.newPage();
}

const steps = (page: Page) => page.getByRole("list", { name: "Get started" }).getByRole("listitem");

test("@release-gate an owner sets up the company from Get started and arrives at Today", async ({ page }) => {
  test.setTimeout(180_000);
  await signUpAndConfirm(page, uniqueEmail("gate"), "Gale Gate");
  const slug = await createCompany(page, uniqueCompanyName("Gate"));
  // A company made before the company form asked for an address has a location without one: the address step is open.
  execFileSync("npx", ["prisma", "db", "execute", "--stdin"], {
    input: `UPDATE location SET address = NULL WHERE tenant_id = (SELECT id FROM tenant WHERE slug = '${slug}');`,
    stdio: ["pipe", "ignore", "inherit"],
  });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Get started" })).toBeVisible();

  // The address.
  await page.getByRole("link", { name: "Continue with the address" }).click();
  await page.waitForURL(new RegExp(`/t/${slug}/settings/locations\\?from=start$`));
  await page.getByLabel("Street and number").fill("1 Pine St");
  await page.getByLabel("City").fill("Seattle");
  await page.getByLabel("State or region").fill("WA");
  await page.getByLabel("Postal code").fill("98101");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(new RegExp(`/t/${slug}$`));
  await expect(steps(page).first()).toHaveText(/Address and opening hours, done/);

  // A service; from the setup, the next step opens at once.
  await page.getByRole("link", { name: "Continue with services" }).click();
  await page.getByRole("link", { name: "New service" }).first().click();
  await page.getByLabel("Name").fill("Gutter cleaning");
  await page.getByLabel("Minutes").fill("30");
  await page.getByLabel("Price").fill("95");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(new RegExp(`/t/${slug}/settings/tax\\?from=start$`));

  // The tax rate.
  await page.getByLabel("Tax rate in percent").fill("8.875");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(new RegExp(`/t/${slug}$`));
  await expect(steps(page).nth(2)).toHaveText(/Tax, done/);

  // An employee.
  await page.getByRole("link", { name: "Continue with the team" }).click();
  await page.waitForURL(new RegExp(`/t/${slug}/team/employees\\?from=start$`));
  await page.getByRole("button", { name: "Add employee" }).first().click();
  await page.getByRole("dialog", { name: "Add employee" }).getByLabel("Full name").fill("Eli Employee");
  await page.getByRole("dialog", { name: "Add employee" }).getByRole("button", { name: "Save", exact: true }).click();

  // Every step is done; closing the list shows Today.
  await page.waitForURL(new RegExp(`/t/${slug}$`));
  await expect(steps(page)).toHaveText([/, done/, /, done/, /, done/, /, done/]);
  await page.getByRole("button", { name: "Close the list" }).click();
  await expect(page.getByRole("heading", { name: /^Today, / })).toBeVisible();
});

type Money = {
  slug: string;
  office: string;
  specialist: { name: string };
  service: string;
  customers: Record<"cancel", { name: string }>;
  orders: Record<"noEmail", { id: string }>;
};

test.describe("@release-gate orders and invoices", () => {
  let money: Money;
  test.beforeAll(() => {
    const output = execFileSync("npx", ["tsx", "e2e/setup/money-company.ts"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    money = JSON.parse(output.trim().split("\n").at(-1)!) as Money;
  });

  test("@release-gate a new order for a customer is created and confirmed", async ({ browser }) => {
    const page = await signedIn(browser, money.office);
    await page.goto(`/t/${money.slug}/orders/new`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("combobox", { name: "Customer" }).fill(money.customers.cancel.name);
    await page
      .getByRole("option", { name: new RegExp(`^${money.customers.cancel.name}`) })
      .first()
      .click();
    await page.getByLabel("Service 1", { exact: true }).selectOption({ label: money.service });
    await page.getByLabel("Employee").selectOption({ label: money.specialist.name });
    await page.getByRole("group", { name: "Free times" }).getByRole("button").filter({ hasText: money.specialist.name }).first().click();
    await page.getByRole("button", { name: "Create and confirm" }).click();
    await page.waitForURL(/\/orders\/[0-9a-f-]{36}$/);
    await expect(page.locator("main").getByText("Confirmed", { exact: true }).first()).toBeVisible();
  });

  test("@release-gate an invoice is issued and paid on its page", async ({ browser }) => {
    const page = await signedIn(browser, money.office);
    await page.goto(`/t/${money.slug}/orders/${money.orders.noEmail.id}`);
    await page.getByRole("link", { name: "Draft" }).first().click();
    await page.waitForURL(/\/invoices\/[0-9a-f-]{36}$/);
    await page.getByRole("button", { name: "Issue", exact: true }).click();
    await page
      .getByRole("dialog", { name: /^Issue invoice to / })
      .getByRole("button", { name: "Issue", exact: true })
      .click();
    await expect(page.getByRole("heading", { name: /^Invoice INV-\d+$/, level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "Record payment" }).click();
    const dialog = page.getByRole("dialog", { name: "Record payment" });
    await dialog.getByLabel("Method").selectOption("CASH");
    await dialog.getByRole("button", { name: /^Record \$/ }).click();
    await expect(page.getByRole("status").getByText("The payment was recorded.")).toBeVisible();
    await expect(page.locator("main").getByText("Paid", { exact: true }).first()).toBeVisible();
  });
});

test.describe("@release-gate a quote from its link", () => {
  // The page of a quote works without JavaScript (PILOT-F4, done when 3): the customer reads and accepts with plain forms.
  test.use({ javaScriptEnabled: false });

  test("@release-gate a customer accepts a quote on the host of the company, and the office plans the visit of its order", async ({ page, browser }) => {
    const output = execFileSync("npx", ["tsx", "e2e/setup/quote-company.ts"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const quote = JSON.parse(output.trim().split("\n").at(-1)!) as { slug: string; office: string; customer: string; token: string; quoteId: string };
    const real = new URL(test.info().project.use.baseURL!);
    await page.goto(`${real.protocol}//${quote.slug}.${real.host}/q/${quote.token}`);
    await expect(page.getByRole("heading", { name: "Your quote" })).toBeVisible();
    await page.getByLabel("Type your name to sign").fill("Rosa Link");
    await page.getByRole("button", { name: "Accept quote" }).click();
    await expect(page.getByText(/^You accepted this quote on .+, signed by Rosa Link\.$/)).toBeVisible();
    await expect(page.getByText(/^What happens next:/)).toBeVisible();

    const office = await signedIn(browser, quote.office);
    await office.goto(`/t/${quote.slug}/orders`);
    await expect(office.getByRole("table", { name: "Open" }).getByRole("row").filter({ hasText: quote.customer })).toContainText("Requested");
    // The accepted quote leads to its order: "Plan visit" opens planning there (PILOT-F4.6).
    await office.goto(`/t/${quote.slug}/quotes/${quote.quoteId}`);
    await expect(office.getByText(/^The customer accepted\. Order SO-\d+ was made\.$/)).toBeVisible();
    await office.getByRole("link", { name: "Plan visit" }).click();
    await expect(office.getByRole("dialog", { name: /^Plan visit for order SO-\d+$/ })).toBeVisible();
  });
});
