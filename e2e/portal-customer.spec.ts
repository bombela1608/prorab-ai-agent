import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { expectNoAxeErrors } from "./helpers";

// PILOT-F6: the pages of a signed-in customer on the host of their company, with the mock of the contract of PILOT-B7
// (src/mocks/portal-customer.ts). The code of every sign-in email of the mock is 123456; an address that starts with
// "new" is a new customer without records, any other one is Maria Perez with example records. Each test signs in with an
// address of its own, so it has its own records.

const WIDTHS = [1280, 390];
const PHONE_HEIGHT = 844;
const CODE = "123456";
const TERMS_VERSION = "2026-07";
/** The rules of axe for landmarks and headings, beside WCAG: every part of the page in a landmark, one main, one h1. */
const LANDMARK_RULES = ["region", "landmark-one-main", "landmark-unique", "landmark-no-duplicate-banner", "landmark-no-duplicate-contentinfo", "page-has-heading-one", "heading-order"];

/** An address on the host of alpha, beside the host of the mock. */
function portalUrl(path: string): string {
  const base = new URL(test.info().project.use.baseURL!);
  return `${base.protocol}//alpha.${base.host}${path}`;
}

const freshEmail = (name = "maria") => `${name}-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6)}@example.com`;
const linkToken = (email: string) => `mock-link-${Buffer.from(email).toString("base64url")}`;

/** Signs in through the REST paths of the sign-in, as the page does, so the browser of `page` holds the session. */
async function signIn(page: Page, email = freshEmail(), name?: string) {
  expect((await page.request.post(portalUrl("/auth/magic-link"), { data: { email } })).status()).toBe(202);
  const answer = await page.request.post(portalUrl("/auth/magic-link/confirm"), { data: { email, code: CODE, terms_version: TERMS_VERSION, ...(name ? { display_name: name } : {}) } });
  expect(answer.status()).toBe(200);
  return email;
}

/** A browser without JavaScript that carries the session of a new sign-in. */
async function withoutJavaScript(browser: Browser, width: number) {
  const setup = await browser.newPage();
  await signIn(setup);
  const storageState = await setup.context().storageState();
  await setup.close();
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width, height: PHONE_HEIGHT }, storageState });
  return context.newPage();
}

/**
 * The name that the page shows for alpha, from its header. Other specs save a brand name in the shared mock
 * (brand.spec), so the name is read, not written here.
 */
async function companyOf(page: Page): Promise<string> {
  return (await page.getByRole("banner").innerText()).trim();
}

/** Nothing on the page scrolls sideways. */
async function fitsWidth(page: Page) {
  const widths = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, view: document.documentElement.clientWidth }));
  expect(widths.page).toBeLessThanOrEqual(widths.view);
}

/** No WCAG problem, and landmarks and headings as axe wants them. */
async function checkPage(page: Page) {
  await expectNoAxeErrors(page);
  const landmarks = await new AxeBuilder({ page }).withRules(LANDMARK_RULES).analyze();
  expect(landmarks.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
  await fitsWidth(page);
}

for (const width of WIDTHS) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: PHONE_HEIGHT } });

    test("a known customer signs in with the code from the email, after a wrong one, and sees what is next", async ({ page }) => {
      const email = freshEmail();
      await page.goto(portalUrl("/sign-in"));
      await expect(page).toHaveTitle(`Sign in to ${await companyOf(page)}`);
      await checkPage(page);
      await page.getByLabel("Email").fill(email);
      await page.getByRole("button", { name: "Email me a link" }).click();

      await expect(page.getByRole("heading", { name: "Check your email", level: 1 })).toBeFocused();
      await expect(page.getByText(`We sent a code to ${email}.`, { exact: false })).toBeVisible();
      await checkPage(page);
      const code = page.getByLabel("Code");
      await code.fill("000000");
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByRole("main").getByRole("alert")).toContainText("The link or code does not work.");
      await expect(code).toHaveAttribute("aria-invalid", "true");

      // The code pasted as a whole, with a space in it.
      await code.fill("123 456");
      await expect(code).toHaveValue(CODE);
      await page.getByRole("button", { name: "Continue" }).click();

      await expect(page).toHaveURL(portalUrl("/"));
      await expect(page.getByRole("heading", { name: "Hello, Maria Perez", level: 1 })).toBeVisible();
      const next = page.getByRole("region", { name: "Next visit" });
      await expect(next).toContainText("Drain cleaning");
      await expect(next).toContainText("With Dina");
      await expect(next.getByRole("link", { name: "Order SO-512" })).toBeVisible();
      const attention = page.getByRole("region", { name: "Needs your attention" });
      await expect(attention.getByRole("link", { name: /^Invoice INV-104 \$120\.00 overdue since / })).toBeVisible();
      await expect(attention.getByRole("link", { name: /^Quote Q-208 Answer by .+ · \$1,815\.00$/ })).toBeVisible();
      const recent = page.getByRole("region", { name: "Recent orders" });
      await expect(recent.getByRole("listitem")).toHaveCount(3);
      await expect(recent.getByRole("listitem").first()).toContainText("SO-512");
      await expect(recent.getByRole("link", { name: "All orders" })).toHaveAttribute("href", "/orders");
      await expect(page.getByRole("navigation", { name: "Your account" }).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
      await checkPage(page);
    });

    test("a new customer opens the link of the email, gives a name once, and starts with empty lists", async ({ page }) => {
      const email = freshEmail("new");
      expect((await page.request.post(portalUrl("/auth/magic-link"), { data: { email } })).status()).toBe(202);
      await page.goto(portalUrl(`/sign-in#${linkToken(email)}`));
      // Opening the link alone signs nobody in, and the token leaves the address at once.
      await expect(page.getByRole("heading", { name: "Sign in", level: 1 })).toBeVisible();
      await expect(page).toHaveURL(portalUrl("/sign-in"));
      await checkPage(page);
      await page.getByRole("button", { name: "Sign in" }).click();

      const name = page.getByLabel("Your name");
      await expect(name).toBeVisible();
      await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
      await name.fill("Ana Novak");
      await page.getByRole("button", { name: "Sign in" }).click();

      await expect(page.getByRole("heading", { name: "Hello, Ana Novak", level: 1 })).toBeVisible();
      await expect(page.getByText("No visit is planned.")).toBeVisible();
      await expect(page.getByText("Nothing needs your answer.")).toBeVisible();
      await expect(page.getByText("You have no orders yet.")).toBeVisible();
      for (const [tab, empty] of [
        ["Orders", "You have no orders yet."],
        ["Quotes", "You have no quotes yet."],
        ["Invoices", "You have no invoices yet."],
      ]) {
        await page.getByRole("navigation", { name: "Your account" }).getByRole("link", { name: tab }).click();
        await expect(page.getByText(empty)).toBeVisible();
      }
      await page.getByRole("navigation", { name: "Your account" }).getByRole("link", { name: "Profile" }).click();
      await expect(page.getByText("You have no saved address yet.")).toBeVisible();
      await checkPage(page);
    });

    test("without JavaScript the customer reads the orders, an order, a quote and an invoice", async ({ browser }) => {
      const page = await withoutJavaScript(browser, width);
      const nav = page.getByRole("navigation", { name: "Your account" });
      await page.goto(portalUrl("/"));
      await nav.getByRole("link", { name: "Orders" }).click();
      await expect(page).toHaveTitle("Your orders");
      await expect(page.getByRole("region", { name: "Coming" }).getByRole("link")).toHaveCount(1);
      await expect(page.getByRole("region", { name: "Earlier" }).getByRole("link")).toHaveCount(2);

      const company = await companyOf(page);
      await page.getByRole("link", { name: /^Drain cleaning · SO-512/ }).click();
      await expect(page.getByRole("heading", { name: "Order SO-512", level: 1 })).toBeVisible();
      await expect(page.getByText("Confirmed", { exact: true })).toBeVisible();
      await expect(page.getByRole("table", { name: "Lines of order SO-512" }).getByRole("row")).toHaveCount(2);
      // Moving and cancelling come with PILOT-B6: the page says whom to ask.
      await expect(page.getByText(`To move or cancel a visit, call ${company}.`, { exact: false })).toBeVisible();
      await expect(page.getByRole("button")).toHaveCount(0);

      await nav.getByRole("link", { name: "Quotes" }).click();
      await page.getByRole("link", { name: /^Quote Q-208/ }).click();
      await expect(page.getByRole("heading", { name: "Quote Q-208", level: 1 })).toBeVisible();
      await expect(page.getByText("Waiting for your answer")).toBeVisible();
      await expect(page.getByText("$1,815.00", { exact: true })).toBeVisible();
      await expect(page.getByText(`To accept or decline this quote, open the link in the email from ${company}.`)).toBeVisible();

      await nav.getByRole("link", { name: "Invoices" }).click();
      await expect(page.getByRole("link", { name: /^Invoice INV-097 Paid · \$180\.00$/ })).toBeVisible();
      await page.getByRole("link", { name: /^Invoice INV-104/ }).click();
      await expect(page.getByRole("heading", { name: "Invoice INV-104", level: 1 })).toBeVisible();
      await expect(page.getByText(/^Overdue since /)).toBeVisible();
      // Paying online comes with PILOT-B5: the page says how to pay.
      await expect(page.getByText(`To pay this invoice, call ${company} or use the link in their email.`)).toBeVisible();
      await page.context().close();
    });
  });
}

test("without JavaScript the customer saves the details and the addresses, is told about a wrong phone, and signs out", async ({ browser }) => {
  const page = await withoutJavaScript(browser, 390);
  await page.goto(portalUrl("/profile"));
  await expect(page).toHaveTitle("Your profile");
  const details = page.getByRole("region", { name: "Your details" });
  await expect(details.getByText(/@example\.com$/)).toBeVisible();

  await details.getByLabel("Phone").fill("12");
  await details.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("region", { name: "Your details" }).getByRole("alert")).toHaveText("Check this field.");
  await expect(page.getByRole("region", { name: "Your details" }).getByLabel("Phone")).toHaveAttribute("aria-invalid", "true");

  await page.getByRole("region", { name: "Your details" }).getByLabel("Name").fill("Maria Perez-Lopez");
  await page.getByRole("region", { name: "Your details" }).getByLabel("Phone").fill("(206) 555-0177");
  await page.getByRole("region", { name: "Your details" }).getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("region", { name: "Your details" }).getByRole("status")).toHaveText("Saved.");
  await expect(page.getByRole("region", { name: "Your details" }).getByLabel("Name")).toHaveValue("Maria Perez-Lopez");
  await expect(page.getByRole("region", { name: "Your details" }).getByLabel("Phone")).toHaveValue("+12065550177");

  // A new address, then a change of the saved one.
  await page.getByText("Add address").click();
  const added = page.getByRole("form", { name: "Add address" });
  await added.getByLabel("Name of the place (optional)").fill("Office");
  await added.getByLabel("Street and number").fill("400 Pine St");
  await added.getByLabel("City").fill("Seattle");
  await added.getByLabel("State").fill("WA");
  await added.getByLabel("ZIP code").fill("98101");
  await added.getByRole("button", { name: "Save address" }).click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("The address is saved.");
  await expect(page.getByText("400 Pine St, Seattle, WA 98101")).toBeVisible();

  await page.getByText("12 Pine St, Apt 4, Seattle, WA 98101").click();
  const home = page.getByRole("form", { name: "Edit Home" });
  await home.getByLabel("Street and number").fill("14 Pine St");
  await home.getByRole("button", { name: "Save address" }).click();
  await expect(page.getByText("14 Pine St, Apt 4, Seattle, WA 98101")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(portalUrl("/sign-in"));
  await page.goto(portalUrl("/orders"));
  await expect(page).toHaveURL(portalUrl("/sign-in"));
  await page.context().close();
});

test("a link that was used already says so and offers a new one", async ({ page, browser }) => {
  const email = freshEmail();
  await signIn(page, email);
  const other = await browser.newPage();
  await other.goto(portalUrl(`/sign-in#${linkToken(email)}`));
  await other.getByRole("button", { name: "Sign in" }).click();
  await expect(other.getByRole("main").getByRole("alert")).toContainText("The link or code does not work.");
  await other.getByRole("link", { name: "Send a new link" }).click();
  await expect(other.getByRole("button", { name: "Email me a link" })).toBeVisible();
  await other.close();
});

for (const width of WIDTHS) {
  test(`signed out, the first page shows the company and sign-in, and a customer page leads to sign-in, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: PHONE_HEIGHT });
    await page.goto(portalUrl("/"));
    await expect(page.getByRole("heading", { name: `Welcome to ${await companyOf(page)}`, level: 1 })).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await checkPage(page);
    await page.getByRole("link", { name: "Sign in" }).click();
    await expect(page).toHaveURL(portalUrl("/sign-in"));
    for (const path of ["/orders", "/quotes", "/invoices", "/profile"]) {
      await page.goto(portalUrl(path));
      await expect(page, path).toHaveURL(portalUrl("/sign-in"));
    }
  });
}

/** Every page of a signed-in customer with axe, which needs JavaScript; the tests above read them without it. */
for (const width of WIDTHS) {
  test(`the pages of a signed-in customer have no axe problems and fit at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: PHONE_HEIGHT });
    await signIn(page);
    const nav = page.getByRole("navigation", { name: "Your account" });
    await page.goto(portalUrl("/"));
    await checkPage(page);
    for (const [tab, first] of [
      ["Orders", /^Drain cleaning · SO-512/],
      ["Quotes", /^Quote Q-208/],
      ["Invoices", /^Invoice INV-104/],
    ] as const) {
      await nav.getByRole("link", { name: tab }).click();
      await expect(nav.getByRole("link", { name: tab })).toHaveAttribute("aria-current", "page");
      await checkPage(page);
      await page.getByRole("main").getByRole("link", { name: first }).click();
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await checkPage(page);
    }
    await nav.getByRole("link", { name: "Profile" }).click();
    await page.getByText("Add address").click();
    await checkPage(page);
  });
}
