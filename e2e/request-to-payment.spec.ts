import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { uniqueEmail } from "./real";
import { REAL_URL } from "./ports";

// MVP-I4: one request all the way to the money, with the real server, the worker and Mailpit. The company and the
// orders that the variants start from come from e2e/setup/money-company.ts.

const REAL = REAL_URL;
const MAILPIT = "http://localhost:8025";
/** The name of the session cookie, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const SESSION_COOKIE = "__Host-session";
/** Where the cookie belongs. Its prefix __Host- needs Secure and Path=/; Chromium refuses it with `url` on http. */
const HOST_COOKIE = { domain: new URL(REAL).hostname, path: "/", secure: true };
const PHONE = { width: 360, height: 740 };
/** How long the worker may take to make the PDF and send it. */
const SENDING_MS = 30_000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

type Order = { id: string; number: string; total: string; visitId: string };
type Customer = { id: string; name: string; email: string | null };
type Setup = {
  slug: string;
  office: string;
  specialist: { cookie: string; name: string };
  service: string;
  customers: Record<"full" | "voided" | "noEmail" | "failing" | "cancel", Customer>;
  orders: Record<"full" | "voided" | "noEmail" | "failing" | "cancelBefore" | "cancelAfter", Order>;
};

let setup: Setup;

test.beforeAll(() => {
  const output = execFileSync("npx", ["tsx", "e2e/setup/money-company.ts"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  setup = JSON.parse(output.trim().split("\n").at(-1)!) as Setup;
});

async function open(browser: Browser, cookie: string, phone = false): Promise<Page> {
  const context = await browser.newContext({ baseURL: REAL, ...(phone ? { viewport: PHONE } : {}) });
  await context.addCookies([{ name: SESSION_COOKIE, value: cookie, ...HOST_COOKIE }]);
  return context.newPage();
}

const base = () => `/t/${setup.slug}`;
const cents = (text: string | null) => Math.round(Number((text ?? "").replace(/[$,]/g, "")) * 100);
/** The balance in the summary of an invoice, order or customer. */
const balanceOf = (page: Page) =>
  page
    .locator("dt")
    .filter({ hasText: /^Balance$/ })
    .locator("xpath=following-sibling::dd")
    .first();

/**
 * MVP-I4, done when 3: the list, the invoice, the order and the customer show the same balance. The customer has this
 * one invoice, so their balance is what is still open on it, and zero once it is paid.
 */
async function sameBalance(page: Page, ids: { invoice: string; order: string; customer: string }, expected: number, number: string) {
  await page.goto(`${base()}/invoices/${ids.invoice}`);
  await expect.poll(async () => cents(await balanceOf(page).textContent())).toBe(expected);
  await page.goto(`${base()}/invoices?view=all`);
  await expect
    .poll(async () =>
      cents(
        await page
          .getByRole("row", { name: new RegExp(`^${number} `) })
          .getByRole("cell")
          .last()
          .textContent(),
      ),
    )
    .toBe(expected);
  await page.goto(`${base()}/orders/${ids.order}`);
  await expect.poll(async () => cents(await balanceOf(page).textContent())).toBe(expected);
  await page.goto(`${base()}/customers/${ids.customer}`);
  await expect.poll(async () => cents(await balanceOf(page).textContent())).toBe(expected);
}

/** The phone shows a step at once and sends it in the background; the office sees it once it is sent. */
async function allSent(phone: Page) {
  await expect(phone.getByText(/steps? will be sent later\./)).toHaveCount(0);
}

async function recordPayment(page: Page, method: "CASH" | "CHECK" | "BANK", amount?: string) {
  await page.getByRole("button", { name: "Record payment" }).click();
  const dialog = page.getByRole("dialog", { name: "Record payment" });
  await dialog.getByLabel("Method").selectOption(method);
  if (amount) await dialog.getByLabel("Amount").fill(amount);
  await dialog.getByRole("button", { name: /^Record \$/ }).click();
  await expect(page.getByRole("status").getByText("The payment was recorded.")).toBeVisible();
}

/** The text of the PDF in the newest email to an address, read by e2e/setup/pdf-text.ts. */
async function pdfText(email: string): Promise<string> {
  let text = "";
  await expect
    .poll(
      () => {
        try {
          text = execFileSync("npx", ["tsx", "e2e/setup/pdf-text.ts", email], { encoding: "utf8" });
          return text.length > 0;
        } catch {
          return false;
        }
      },
      { timeout: SENDING_MS },
    )
    .toBe(true);
  return text;
}

/** Collects the scripts and styles that the Content-Security-Policy refuses on a page. A release gate expects none. */
function refusedByPolicy(page: Page): string[] {
  const refused: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /Content Security Policy|Content-Security-Policy/i.test(message.text())) refused.push(message.text());
  });
  return refused;
}

// MVP-I4, done when 1, 2 and 3: lead, order, visit, draft invoice, issue, email with PDF, part payment, rest, closed
// order, and a check taken back. Nothing is entered twice: the customer comes from the lead, the invoice from the order.
// A release gate for the new order and the invoice (PILOT-B4.4, #415), on the production build with its strict policy.
test("@release-gate a request goes from lead to a paid invoice and a closed order, with the same balance everywhere", async ({ browser }) => {
  test.setTimeout(300_000);
  const office = await open(browser, setup.office);
  const refused = refusedByPolicy(office);
  const name = `Lena Lead ${Date.now().toString(36)}`;
  const email = uniqueEmail("lena");

  // The lead and its order.
  await office.goto(`${base()}/leads`);
  await office.waitForLoadState("networkidle");
  await office.getByRole("button", { name: "New lead" }).click();
  const lead = office.getByRole("dialog", { name: "New lead" });
  await lead.getByLabel("Name").fill(name);
  await lead.getByLabel("Email").fill(email);
  await lead.getByLabel("Need").fill("The kitchen faucet drips.");
  await lead.getByRole("button", { name: "Save" }).click();
  await expect(lead).toHaveCount(0);
  await office.getByRole("link", { name, exact: true }).click();
  await office.getByRole("link", { name: "Create order" }).click();
  await office.waitForURL(/\/orders\/new\?lead=/);
  await office.getByRole("button", { name: "Create customer from the lead" }).click();
  const newCustomer = office.getByRole("dialog", { name: "New customer" });
  await newCustomer.getByRole("button", { name: "Save" }).click();
  await expect(newCustomer).toHaveCount(0);
  await office.getByLabel("Service 1", { exact: true }).selectOption({ label: setup.service });
  await office.getByLabel("Employee").selectOption({ label: setup.specialist.name });
  // A time of the specialist: until the list is loaded again for them, it shows the times of anyone free.
  await office.getByRole("group", { name: "Free times" }).getByRole("button").filter({ hasText: setup.specialist.name }).first().click();
  await office.getByRole("button", { name: "Create and confirm" }).click();
  await office.waitForURL(/\/orders\/[0-9a-f-]{36}$/);
  const orderId = office.url().split("/").at(-1)!;

  // On the phone: start, a photo, cash for part of it, finish.
  const phone = await open(browser, setup.specialist.cookie, true);
  await phone.goto(`${base()}/work`);
  await phone
    .getByRole("link", { name: new RegExp(name) })
    .first()
    .click();
  await phone.getByRole("button", { name: "Start", exact: true }).click();
  await expect(phone.getByRole("heading", { name: "Notes and photos" })).toBeVisible();
  await phone.getByRole("region", { name: "Notes and photos" }).getByLabel("Add photo").setInputFiles({ name: "faucet.png", mimeType: "image/png", buffer: PNG });
  await expect(phone.getByText("faucet.png was added.")).toBeVisible();
  const payment = phone.getByRole("region", { name: "Payment" });
  await payment.getByLabel("Amount").fill("20.00");
  await payment.getByRole("button", { name: "Record payment" }).click();
  await expect(phone.getByRole("status").getByText("$20.00 was recorded.")).toBeVisible();
  await phone.getByRole("button", { name: "Finish", exact: true }).click();
  await phone.getByRole("dialog", { name: "Finish the visit" }).getByRole("button", { name: "Finish" }).click();
  await expect(phone.getByText("Nothing is left to do on this visit.")).toBeVisible();
  await allSent(phone);

  // The draft invoice of the finished order shows the photo; issuing puts the cash on it.
  await office.goto(`${base()}/orders/${orderId}`);
  await expect(office.getByRole("img", { name: "faucet.png" }).or(office.getByText("faucet.png")).first()).toBeVisible();
  await office.getByRole("link", { name: "Draft" }).first().click();
  await office.waitForURL(/\/invoices\/[0-9a-f-]{36}$/);
  const invoiceId = office.url().split("/").at(-1)!;
  await expect(office.getByRole("img", { name: "faucet.png" })).toBeVisible();
  await office.getByRole("button", { name: "Issue and send" }).click();
  const issue = office.getByRole("dialog", { name: `Issue invoice to ${name}` });
  await expect(issue.getByText("Already paid")).toBeVisible();
  await issue.getByRole("button", { name: "Issue and send" }).click();
  await expect(office.getByRole("heading", { name: /^Invoice INV-\d+$/, level: 1 })).toBeVisible();
  const number = (await office.getByRole("heading", { level: 1 }).textContent())!.replace("Invoice ", "");
  const total = cents(
    await office
      .locator("dt")
      .filter({ hasText: /^Total$/ })
      .locator("xpath=following-sibling::dd")
      .first()
      .textContent(),
  );
  // $120.00 + $10.65 tax.
  expect(total).toBe(13_065);
  const customerId = (await office.getByRole("link", { name }).getAttribute("href"))!.split("/").at(-1)!;
  const ids = { invoice: invoiceId, order: orderId, customer: customerId };
  await sameBalance(office, ids, total - 2_000, number);

  // MVP-I4, done when 2: the email has the PDF with number, lines, tax and total.
  const text = await pdfText(email);
  for (const part of [number, setup.service, "$10.65", "$130.65"]) expect(text, `the PDF should contain ${part}`).toContain(part);

  // A check for part of the rest, then the rest, then the check bounces.
  await office.goto(`${base()}/invoices/${invoiceId}`);
  await recordPayment(office, "CHECK", "50.00");
  await sameBalance(office, ids, total - 7_000, number);
  await office.goto(`${base()}/invoices/${invoiceId}`);
  await recordPayment(office, "CASH");
  await sameBalance(office, ids, 0, number);
  await office.goto(`${base()}/orders/${orderId}`);
  await expect(office.locator("main").getByText("Closed", { exact: true }).first()).toBeVisible();

  await office.goto(`${base()}/payments`);
  const check = office.getByRole("row").filter({ hasText: name }).filter({ hasText: "Check" });
  await check.getByRole("button", { name: "Take back" }).click();
  const back = office.getByRole("dialog", { name: /^Take back \$50\.00\?$/ });
  await back.getByLabel("Reason").fill("The check bounced.");
  await back.getByRole("button", { name: "Take back" }).click();
  await sameBalance(office, ids, 5_000, number);
  // A closed order stays closed.
  await office.goto(`${base()}/orders/${orderId}`);
  await expect(office.locator("main").getByText("Closed", { exact: true }).first()).toBeVisible();
  expect(refused).toEqual([]);
});

test("cash that covers the whole order pays the invoice when it is issued and closes the order", async ({ browser }) => {
  const office = await open(browser, setup.office);
  await office.goto(`${base()}/orders/${setup.orders.full.id}`);
  await office.getByRole("link", { name: "Draft" }).first().click();
  await office.getByRole("button", { name: "Issue and send" }).click();
  await office
    .getByRole("dialog", { name: /^Issue invoice to / })
    .getByRole("button", { name: "Issue and send" })
    .click();
  await expect(office.getByRole("heading", { name: /^Invoice INV-\d+$/, level: 1 })).toBeVisible();
  await expect(office.locator("main").getByText("Paid", { exact: true }).first()).toBeVisible();
  await expect.poll(async () => cents(await balanceOf(office).textContent())).toBe(0);
  await office.goto(`${base()}/orders/${setup.orders.full.id}`);
  await expect(office.locator("main").getByText("Closed", { exact: true }).first()).toBeVisible();
});

// A release gate for saving an invoice by hand (invoiceSave, PILOT-B4.4, #415).
test("@release-gate a voided invoice is replaced by a new draft for the same order, which is issued", async ({ browser }) => {
  const office = await open(browser, setup.office);
  const refused = refusedByPolicy(office);
  await office.goto(`${base()}/orders/${setup.orders.voided.id}`);
  await office.getByRole("link", { name: "Draft" }).first().click();
  await office.getByRole("button", { name: "Issue and send" }).click();
  await office
    .getByRole("dialog", { name: /^Issue invoice to / })
    .getByRole("button", { name: "Issue and send" })
    .click();
  await expect(office.getByRole("heading", { name: /^Invoice INV-\d+$/, level: 1 })).toBeVisible();
  await office.getByRole("button", { name: "Void", exact: true }).click();
  const dialog = office.getByRole("dialog", { name: /^Void invoice INV-\d+\?$/ });
  await dialog.getByLabel("Reason").fill("Wrong customer name.");
  await dialog.getByRole("button", { name: "Void" }).click();
  await expect(office.getByRole("status").getByText("The invoice was voided.")).toBeVisible();
  await office.getByRole("link", { name: `New draft for order ${setup.orders.voided.number}` }).click();
  await office.getByRole("button", { name: "Create draft" }).click();
  await expect(office.getByRole("heading", { name: "Draft invoice", level: 1 })).toBeVisible();
  await office.getByRole("button", { name: "Issue and send" }).click();
  await office
    .getByRole("dialog", { name: /^Issue invoice to / })
    .getByRole("button", { name: "Issue and send" })
    .click();
  await expect(office.getByRole("heading", { name: /^Invoice INV-\d+$/, level: 1 })).toBeVisible();
  expect(refused).toEqual([]);
});

test("an invoice without an email is issued without sending, and its PDF can be downloaded", async ({ browser }) => {
  const office = await open(browser, setup.office);
  await office.goto(`${base()}/orders/${setup.orders.noEmail.id}`);
  await office.getByRole("link", { name: "Draft" }).first().click();
  await expect(office.getByRole("button", { name: "Issue and send" })).toHaveCount(0);
  await office.getByRole("button", { name: "Issue", exact: true }).click();
  const dialog = office.getByRole("dialog", { name: /^Issue invoice to / });
  await expect(dialog.getByText("The customer has no email. The invoice is issued without sending, and you can download the PDF.")).toBeVisible();
  await dialog.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(office.getByRole("status").getByText(/^Invoice INV-\d+ was issued\.$/)).toBeVisible();
  await expect(office.getByText("Not sent: the customer has no email.")).toBeVisible();
  // The worker makes the PDF after the invoice is issued; the page shows it when it is loaded again.
  await expect.poll(async () => (await office.reload(), await office.getByRole("link", { name: "Download PDF" }).count()), { timeout: SENDING_MS }).toBe(1);
  const pdf = await office.request.get((await office.getByRole("link", { name: "Download PDF" }).getAttribute("href"))!);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
});

test("a failed email says so, and is sent again when the service is back", async ({ browser }) => {
  test.setTimeout(120_000);
  const office = await open(browser, setup.office);
  const chaos = async (probability: number) => office.request.put(`${MAILPIT}/api/v1/chaos`, { data: { Recipient: { ErrorCode: 451, Probability: probability } } });
  await chaos(100);
  try {
    await office.goto(`${base()}/orders/${setup.orders.failing.id}`);
    await office.getByRole("link", { name: "Draft" }).first().click();
    await office.getByRole("button", { name: "Issue and send" }).click();
    await office
      .getByRole("dialog", { name: /^Issue invoice to / })
      .getByRole("button", { name: "Issue and send" })
      .click();
    await expect(office.getByRole("heading", { name: /^Invoice INV-\d+$/, level: 1 })).toBeVisible();
    await expect.poll(async () => (await office.reload(), await office.getByText(/^Sending to .+ failed on /).count()), { timeout: SENDING_MS }).toBe(1);
  } finally {
    await chaos(0);
  }
  await office.getByRole("button", { name: "Send again" }).click();
  const dialog = office.getByRole("dialog", { name: "Send the invoice again" });
  await expect(dialog.getByLabel("Email")).toHaveValue(setup.customers.failing.email!);
  await dialog.getByRole("button", { name: "Send again" }).click();
  await expect(office.getByRole("status").getByText(`The invoice was sent to ${setup.customers.failing.email}.`)).toBeVisible();
  expect(await mailCount(setup.customers.failing.email!)).toBeGreaterThan(0);
});

/** How many emails Mailpit has for an address. */
async function mailCount(email: string): Promise<number> {
  let count = 0;
  await expect
    .poll(
      async () => {
        const search = (await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`)).json()) as { messages: unknown[] };
        count = search.messages.length;
        return count;
      },
      { timeout: SENDING_MS },
    )
    .toBeGreaterThan(0);
  return count;
}

test("an order is cancelled before its visit started, and after it started once the visit has ended", async ({ browser }) => {
  test.setTimeout(120_000);
  const office = await open(browser, setup.office);
  const menu = async (order: Order) => {
    await office.goto(`${base()}/orders/${order.id}`);
    await office.locator("main").getByRole("button", { name: "More actions" }).click();
    return office.getByRole("menuitem", { name: /Cancel order/ });
  };
  const cancel = async (order: Order) => {
    await (await menu(order)).click();
    const dialog = office.getByRole("dialog", { name: `Cancel order ${order.number}` });
    await dialog.getByLabel("Who cancels?").selectOption({ label: "We do" });
    await dialog.getByLabel("Reason").fill("The customer changed their mind.");
    await dialog.getByRole("button", { name: "Cancel order" }).click();
    await expect(dialog).toHaveCount(0);
  };
  await cancel(setup.orders.cancelBefore);
  await expect(office.locator("main").getByText("Cancelled", { exact: true }).first()).toBeVisible();

  // While its visit runs, the order cannot be cancelled, and the page says why.
  await expect(await menu(setup.orders.cancelAfter)).toBeDisabled();
  await expect(office.locator("main").getByText("A visit is running. It must end first", { exact: false })).toBeVisible();
  // Once the specialist ends the visit with "Must come again", it can.
  const phone = await open(browser, setup.specialist.cookie, true);
  await phone.goto(`${base()}/work/${setup.orders.cancelAfter.visitId}`);
  await phone.getByRole("button", { name: "More steps" }).click();
  await phone.getByRole("button", { name: "Must come again" }).click();
  const reason = phone.getByRole("dialog", { name: "Must come again" });
  await reason.getByLabel("Reason").fill("The customer wants to stop.");
  await reason.getByRole("button", { name: "Save" }).click();
  await expect(phone.getByText("Not finished", { exact: true }).first()).toBeVisible();
  await allSent(phone);
  await cancel(setup.orders.cancelAfter);
  await expect(office.locator("main").getByText("Cancelled", { exact: true }).first()).toBeVisible();
});
