import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { linkFromMail } from "./real";

// PILOT-I2, Done when 2 and 3, the part that runs against fakes now (#459): a quote that needs an approval, accepted
// through the link of its email, becomes an order; the visit is done, the invoice is issued, paid in cash and by card,
// and each payment gets its receipt; refunds with and without a credit note change the invoice as the office expects.
// The real server, its worker (with PAYMENTS_ADAPTER=fake, see playwright.config.ts) and Mailpit.
//
// The approval button (#618) and the quote page of the customer (#573) are not on main yet, so those steps, and the
// refunds whose dialogs come with #645, send the same operations through e2e/setup/quote-steps.ts. The card payment is
// written there as the message of the provider will write it. What needs the adapter `stripe` and its messages
// (PILOT-B5 part 2) is marked below and waits for it.

const MAILPIT = "http://localhost:8025";
/** The name of the session cookie, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const SESSION_COOKIE = "__Host-session";
/** How long the worker may take for an email, a receipt or a refund at the provider: it runs about every second. */
const WORKER_MS = 30_000;
/** The price of the service in e2e/setup/quote-payment-company.ts, and its tax of 8.875%. */
const PRICE = 12_000;
const TAX_RATE = 0.08875;
const QUANTITY = 2;
/** The total of the quote, the order and the invoice, in cents. */
const TOTAL = Math.round(PRICE * QUANTITY * (1 + TAX_RATE));
/** The part paid in cash; the card pays the rest. */
const CASH = 6_130;
const CARD = TOTAL - CASH;
const CARD_REFUND = 5_000;
const CASH_REFUND = 1_000;
const SIGNED_NAME = "Quinn Quote";

type Setup = { tenantId: string; slug: string; office: string; customer: { id: string; email: string } } & Record<string, unknown>;
type Payment = { status: string; refunded: { amount: string }; receipt: { name: string } | null; refunds: Record<string, unknown>[] };

let setup: Setup;

const lastLine = (output: string) => JSON.parse(output.trim().split("\n").at(-1)!);

test.beforeAll(() => {
  setup = lastLine(execFileSync("npx", ["tsx", "e2e/setup/quote-payment-company.ts"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Setup;
});

/** Runs a step of e2e/setup/quote-steps.ts and returns its answer. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const step = (name: string, input: Record<string, unknown> = {}): any =>
  lastLine(execFileSync("npx", ["tsx", "e2e/setup/quote-steps.ts", name, JSON.stringify({ ...input, setup })], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
const invoiceOf = (invoiceId: string) => step("invoice", { invoiceId });
const paymentOf = (paymentId: string): Payment => step("payment", { paymentId });

const cents = (text: string | null) => Math.round(Number((text ?? "").replace(/[$,]/g, "")) * 100);
const dollars = (amount: number) => `$${(amount / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;

/** A page of the office, signed in. */
async function officePage(browser: Browser): Promise<Page> {
  const baseURL = test.info().project.use.baseURL!;
  const context = await browser.newContext({ baseURL });
  // Its prefix __Host- needs Secure and Path=/; Chromium refuses it with `url` on http.
  await context.addCookies([{ name: SESSION_COOKIE, value: setup.office, domain: new URL(baseURL).hostname, path: "/", secure: true }]);
  return context.newPage();
}

/** The balance in the summary of an invoice. */
const balanceOf = (page: Page) =>
  page
    .locator("dt")
    .filter({ hasText: /^Balance$/ })
    .locator("xpath=following-sibling::dd")
    .first();

/** Has an email to this address whose subject contains `subject` arrived in Mailpit? */
async function mailArrived(to: string, subject: string): Promise<boolean> {
  const search = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}" subject:"${subject}"`)}`);
  return ((await search.json()) as { messages: unknown[] }).messages.length > 0;
}

test("a quote with an approval goes all the way to a card payment, its receipts and refunds", async ({ browser }) => {
  test.setTimeout(300_000);
  const { customer } = setup;

  // The specialist sends the quote; their limit is zero, so it waits for an approval and has no link yet.
  const quote = step("quote", { quantity: QUANTITY });
  expect(quote).toMatchObject({ status: "PENDING_APPROVAL", publicUrl: null });

  // The office finds it among the quotes to approve, and approves it; then it is emailed to the customer.
  const page = await officePage(browser);
  await page.goto(`/t/${setup.slug}/quotes?view=toApprove`);
  const row = page.getByRole("table", { name: "To approve" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: quote.number }) });
  await expect(row).toContainText(dollars(TOTAL));
  expect(step("approve", { quoteId: quote.id })).toMatchObject({ status: "SENT" });

  // The link of the email leads to the host of the company; the customer accepts there.
  const link = new URL(await linkFromMail(customer.email, /^\/q\/[^/]+$/));
  expect(link.host).toBe(`${setup.slug}.${new URL(test.info().project.use.baseURL!).host}`);
  const accepted = step("accept", { token: link.pathname.split("/")[2], name: SIGNED_NAME });
  expect(accepted.quoteAcceptByToken).toEqual({ errors: [], quote: { status: "ACCEPTED", acceptedName: SIGNED_NAME } });

  // The accepted quote is an order in `requested`; after the visit it is completed, and its invoice is issued.
  const visit = step("visit", { quoteId: quote.id });
  expect(visit.quoteOrder).toMatchObject({ status: "REQUESTED" });
  expect(visit.order).toMatchObject({ status: "COMPLETED", total: { amount: String(TOTAL) } });
  const invoiceId: string = visit.invoiceId;
  const issued = invoiceOf(invoiceId);
  expect(issued).toMatchObject({ status: "OPEN", total: { amount: String(TOTAL) }, balance: { amount: String(TOTAL) } });
  await expect.poll(() => mailArrived(customer.email, issued.number), { timeout: WORKER_MS, message: "No email of the invoice" }).toBe(true);

  // The owner lets the company email receipts; the customer pays a part in cash and the rest by card.
  step("receiptsOn");
  const cashId: string = step("cash", { invoiceId, amount: CASH }).id;
  expect(invoiceOf(invoiceId)).toMatchObject({ status: "PARTIALLY_PAID", balance: { amount: String(CARD) } });
  const cardId: string = step("card", { invoiceId, amount: CARD }).id;
  expect(invoiceOf(invoiceId)).toMatchObject({ status: "PAID", balance: { amount: "0" } });
  await page.goto(`/t/${setup.slug}/invoices/${invoiceId}`);
  await expect.poll(async () => cents(await balanceOf(page).textContent())).toBe(0);

  // Each payment gets its receipt R-n, and the customer one email for each.
  for (const id of [cashId, cardId]) {
    await expect.poll(() => paymentOf(id).receipt?.name ?? null, { timeout: WORKER_MS, message: "No receipt" }).toMatch(/^R-\d+\.pdf$/);
  }
  for (const amount of [CASH, CARD]) {
    await expect.poll(() => mailArrived(customer.email, `Receipt for ${dollars(amount)}`), { timeout: WORKER_MS, message: `No receipt email of ${dollars(amount)}` }).toBe(true);
  }

  // A part of the card payment goes back through the provider in the worker, with a credit note: the invoice stays paid.
  step("refund", { paymentId: cardId, amount: CARD_REFUND, creditNote: true, invoiceId });
  await expect.poll(() => paymentOf(cardId).status, { timeout: WORKER_MS, message: "The card refund did not settle" }).toBe("PARTIALLY_REFUNDED");
  expect(paymentOf(cardId)).toMatchObject({
    refunded: { amount: String(CARD_REFUND) },
    refunds: [{ amount: { amount: String(CARD_REFUND) }, settledAt: expect.any(String), failedAt: null, creditNote: { number: expect.stringMatching(/^CN-\d+$/) } }],
  });
  expect(invoiceOf(invoiceId)).toMatchObject({ status: "PAID", balance: { amount: "0" }, creditNotes: [{ amount: { amount: String(CARD_REFUND) } }] });

  // A part of the cash goes back without a credit note: it settles at once, and the customer owes it again.
  step("refund", { paymentId: cashId, amount: CASH_REFUND, creditNote: false, invoiceId });
  expect(paymentOf(cashId)).toMatchObject({ status: "PARTIALLY_REFUNDED", refunded: { amount: String(CASH_REFUND) } });
  expect(invoiceOf(invoiceId)).toMatchObject({ status: "PARTIALLY_PAID", balance: { amount: String(CASH_REFUND) } });
  await page.reload();
  await expect.poll(async () => cents(await balanceOf(page).textContent())).toBe(CASH_REFUND);
});

// They need the adapter `stripe` and its messages (PILOT-B5 part 2), and the Stripe account of the owner.
test.fixme("the customer pays the invoice on the payment page of the provider", () => {});
test.fixme("a message of the provider held back for 10 minutes does not let the customer pay twice", () => {});
test.fixme("a lost dispute takes the money off the invoice", () => {});
