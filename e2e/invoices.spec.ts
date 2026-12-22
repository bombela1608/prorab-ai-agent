import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, freshRecord, reactStarted, scrollsSideways, signIn } from "./helpers";

// MVP-F9, part invoices, on the mock. The fixtures of alpha have an invoice in each status (src/mocks/orders.ts):
// INV-1 partly paid by a deposit, INV-2 paid, INV-3 void, a draft, INV-5 partly paid in cash, INV-6 open and 5 days late,
// INV-7 open for Kim Moss as well, and a finished order of Rachel Cole with nothing billed. A test that voids an invoice,
// bills an order or takes a payment back makes its own with freshRecord, so the others and a retry find these as they are.

const views = (page: Page) => page.getByRole("navigation", { name: "Views of the invoices" });
const row = (page: Page, text: string | RegExp) => page.getByRole("row", { name: text });
/** The balance in the summary of an invoice, order or customer. */
const balanceOf = (page: Page) =>
  page
    .locator("dt")
    .filter({ hasText: /^Balance$/ })
    .locator("xpath=following-sibling::dd")
    .first();

/** The rows under the lines of an invoice, term and value, as the page shows them (#357). */
const totalsOf = (page: Page) =>
  page
    .getByLabel("Totals", { exact: true })
    .locator("dt")
    .evaluateAll((terms) => terms.map((term) => [term.textContent, term.nextElementSibling?.textContent]));

/** How long the first open of an invoice may take, while the dev server compiles its page. */
const INVOICE_OPEN_MS = 30_000;

/** Opens an invoice of a view with the button of its row, once React runs. */
async function openInvoice(page: Page, view: string, text: string | RegExp) {
  await page.goto(`/t/alpha/invoices?view=${view}`);
  await reactStarted(page);
  await row(page, text).first().getByRole("button").first().click();
  // The first open of an invoice compiles its page on a busy CI runner, which took longer than 10 s once.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^(Invoice INV-\d+|Draft invoice)$/, { timeout: INVOICE_OPEN_MS });
}

test("the list opens with the overdue invoices and has a view for each state", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/invoices");
  await expect(page.getByRole("heading", { name: "Invoices", level: 1 })).toBeVisible();
  await expect(views(page).getByRole("link", { name: /Overdue/ })).toHaveAttribute("aria-current", "page");
  await expect(row(page, /INV-6/)).toContainText("5 days late");
  await expectNoAxeErrors(page);

  await views(page).getByRole("link", { name: /^Open/ }).click();
  await expect(row(page, /INV-1 /)).toContainText("Partly paid");
  await expect(row(page, /INV-6/)).toContainText("Open");
  await views(page)
    .getByRole("link", { name: /Drafts/ })
    .click();
  await expect(row(page, /Draft/).first()).toBeVisible();
  await views(page).getByRole("link", { name: /Paid/ }).click();
  await expect(row(page, /INV-2/)).toContainText("Paid");
  await views(page).getByRole("link", { name: /All/ }).click();
  await expect(row(page, /INV-3/)).toContainText("Void");
});

// MVP-F9, done when 1: each status of an invoice shows the right buttons, and a role that can only view sees none.
for (const [view, text, shown, hidden] of [
  ["drafts", /Draft/, ["Edit lines", "Discard draft", "Issue and send"], ["Send again", "Void"]],
  ["overdue", /INV-6/, ["Send again", "Void"], ["Edit lines", "Issue and send"]],
  ["open", /INV-5/, ["Send again"], ["Void", "Issue and send"]],
  ["paid", /INV-2/, ["Send again"], ["Void", "Edit lines"]],
  ["all", /INV-3/, [], ["Send again", "Void", "Issue and send"]],
] as const) {
  test(`an invoice in view ${view} (${text}) shows ${shown.join(", ") || "no buttons"}`, async ({ page }) => {
    await signIn(page, "Owner", "/t/alpha/invoices");
    await openInvoice(page, view, text);
    for (const name of shown) await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    for (const name of hidden) await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  });
}

// Issue #236: the invoice shows the name of the job of its order.
test("an invoice of an order with a job name shows the job", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/invoices");
  await openInvoice(page, "open", /INV-1 /);
  const job = page.locator("dt").filter({ hasText: /^Job$/ }).locator("xpath=following-sibling::dd").first();
  await expect(job).toHaveText("Basement AC repair");
});

test("operations sees invoices without any button", async ({ page }) => {
  await signIn(page, "Operations", "/t/alpha/invoices?view=drafts");
  await expect(page.getByRole("link", { name: "New invoice" })).toHaveCount(0);
  await openInvoice(page, "drafts", /Draft/);
  await expect(page.getByRole("heading", { name: "Draft invoice" })).toBeVisible();
  for (const name of ["Edit lines", "Discard draft", "Issue and send", "Issue"]) await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
});

test("issuing shows the final document with tax, the address and the due date, then sends it", async ({ page }) => {
  // #243: the document shows the phone and email of the company under its address.
  await signIn(page, "Owner", "/t/alpha/settings/locations");
  const contact = page.getByRole("region", { name: "Company phone and email" });
  await contact.getByLabel("Phone").fill("(206) 555-0142");
  await contact.getByRole("button", { name: "Update phone and email" }).click();
  await expect(page.getByText("The phone and email are saved.")).toBeVisible();
  await page.goto("/t/alpha/invoices?view=drafts");
  await openInvoice(page, "drafts", /Draft/);
  await page.getByRole("button", { name: "Issue and send" }).click();
  const dialog = page.getByRole("dialog", { name: /^Issue invoice to / });
  await expect(dialog.getByRole("columnheader", { name: "Tax" })).toBeVisible();
  await expect(dialog.getByText("(206) 555-0142", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/^Send to: .+@.+/)).toBeVisible();
  await expect(dialog.getByText(/^Due in 14 days: \w+ \d+, \d{4}$/)).toBeVisible();
  await expect(dialog.getByText("The invoice gets its number and can no longer be changed or deleted.")).toBeVisible();
  await expectNoAxeErrors(page);
  await dialog.getByRole("button", { name: "Issue and send" }).click();
  await expect(page.getByRole("status").getByText(/^Invoice INV-\d+ was issued and is being sent to .+@.+\.$/)).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Invoice INV-\d+$/, level: 1 })).toBeVisible();
  await expect(page.getByText(/^Sent to .+@.+ on /)).toBeVisible();
  await expect(page.getByRole("link", { name: "Download PDF" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit lines" })).toHaveCount(0);
});

test("a voided invoice offers a new draft for its order, with the same lines", async ({ page }) => {
  const invoice = await freshRecord(page, "invoice", { customer: "Kim Moss", services: ["AC repair"], dueInDays: -5 });
  await signIn(page, "Owner", `/t/alpha/invoices/${invoice.id}`);
  await expect(page.getByRole("heading", { name: `Invoice ${invoice.number}`, level: 1 })).toBeVisible({ timeout: INVOICE_OPEN_MS });
  await expect(page.getByRole("cell", { name: "AC repair" })).toBeVisible();
  await page.getByRole("button", { name: "Void", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Void invoice ${invoice.number}?` });
  await dialog.getByRole("button", { name: "Void" }).click();
  await expect(dialog.getByText("Fill this in.")).toBeVisible();
  await dialog.getByLabel("Reason").fill("Wrong customer name.");
  await dialog.getByRole("button", { name: "Void" }).click();
  await expect(page.getByRole("status").getByText("The invoice was voided.")).toBeVisible();
  await page.getByRole("link", { name: `New draft for order ${invoice.orderNumber}` }).click();
  await expect(page.getByText(/^AC repair · 1 · /)).toBeVisible();
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByRole("heading", { name: "Draft invoice", level: 1 })).toBeVisible();
  await expect(page.getByRole("cell", { name: "AC repair" })).toBeVisible();
});

test("a new invoice starts from a finished order with nothing billed, and its draft can be edited", async ({ page }) => {
  const order = await freshRecord(page, "order", { customer: "Rachel Cole", services: ["Camera check"], status: "COMPLETED" });
  await signIn(page, "Owner", "/t/alpha/invoices");
  await page.getByRole("link", { name: "New invoice" }).click();
  await page
    .getByRole("region", { name: "From a finished order" })
    .getByRole("link", { name: new RegExp(`^${order.number} · Rachel Cole`) })
    .click();
  await expect(page.getByText(/^Camera check · 1 · /)).toBeVisible();
  // A second click while the draft opens makes no second draft, which would bill the same lines twice.
  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && (request.postDataJSON() as { operationName?: string } | null)?.operationName === "InvoiceSave") saves.push(request.headers()["idempotency-key"]);
  });
  // The page of the draft loads slowly, as on a phone.
  await page.route(/\/t\/alpha\/invoices\/(?!new)[^/?]+/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue();
  });
  const create = page.getByRole("button", { name: "Create draft" });
  const saved = page.waitForResponse((response) => response.request().postDataJSON()?.operationName === "InvoiceSave");
  await create.click();
  await saved;
  await create.click({ force: true });
  await expect(page.getByRole("heading", { name: "Draft invoice", level: 1 })).toBeVisible();
  expect(saves).toHaveLength(1);
  await page.unrouteAll();

  await page.getByRole("button", { name: "Edit lines" }).click();
  await page.getByLabel("Quantity").or(page.getByLabel("Qty")).first().fill("2");
  // While lines are being edited the draft cannot be issued: that would issue the lines saved before (#258).
  await expect(page.getByRole("button", { name: "Issue and send" }).or(page.getByRole("button", { name: "Issue", exact: true }))).toHaveCount(0);
  await page.getByLabel("Discount").first().fill("25");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status").getByText("The draft was saved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Issue and send" }).or(page.getByRole("button", { name: "Issue", exact: true }))).toHaveCount(1);
  // The line shows its discount, so quantity × price and the total agree (#251).
  await expect(page.getByRole("row", { name: /Camera check 2 .* −\$25\.00/ })).toBeVisible();
  expect(await scrollsSideways(page)).toBe(false);
  // Under the lines, the money from the API (#357): 2 × $80.00 − $25.00 = $135.00, and 8.875 % tax on it.
  await expect.poll(() => totalsOf(page)).toEqual([
    ["Discounts on the lines", "−$25.00"],
    ["Subtotal", "$135.00"],
    ["Tax 8.875 %", "$11.98"],
    ["Total", "$146.98"],
    ["Paid", "$0.00"],
    ["Balance", "$146.98"],
  ]);
});

test("an invoice shows its subtotal, tax, total, what was paid and what is left under the lines (#357)", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/invoices");
  await openInvoice(page, "all", /INV-5 /);
  const rows = await totalsOf(page);
  const value = (term: string) => rows.find(([name]) => name === term)?.[1] ?? null;
  const cents = (text: string | null | undefined) => Math.round(Number((text ?? "").replace(/[$,−]/g, "")) * 100);
  expect(rows.map(([term]) => term)).toEqual(["Subtotal", "Tax 8.875 %", "Total", "Paid", "Balance"]);
  expect(cents(value("Subtotal")) + cents(value("Tax 8.875 %"))).toBe(cents(value("Total")));
  // INV-5 is partly paid in cash: the paid row and the summary above agree, and paid and balance make the total.
  expect(cents(value("Paid"))).toBeGreaterThan(0);
  expect(cents(value("Paid")) + cents(value("Balance"))).toBe(cents(value("Total")));
  await expect(page.locator("dt").filter({ hasText: /^Paid$/ }).first().locator("xpath=following-sibling::dd")).toHaveText(value("Paid")!);
});

test("send again asks for the address and says where it went", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/invoices");
  await openInvoice(page, "open", /INV-1 /);
  await page.getByRole("button", { name: "Send again" }).click();
  const dialog = page.getByRole("dialog", { name: "Send the invoice again" });
  await dialog.getByLabel("Email").fill("accounts@stone.example");
  await dialog.getByRole("button", { name: "Send again" }).click();
  await expect(page.getByRole("status").getByText("The invoice was sent to accounts@stone.example.")).toBeVisible();
  await expect(page.getByText(/^Sent to accounts@stone\.example on /)).toBeVisible();
});

// MVP-F9, part payments.

test("recording a payment on an invoice suggests its balance and today, and the balance loads again everywhere", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/invoices");
  await openInvoice(page, "open", /INV-1 /);
  const customerHref = (await page.getByRole("link", { name: "Jane Stone" }).getAttribute("href"))!;
  const orderHref = (await page.getByRole("definition").getByRole("link", { name: /^SO-\d+$/ }).getAttribute("href"))!;
  const invoiceUrl = page.url();
  const customerBalance = async () => {
    await page.goto(customerHref);
    return balanceOf(page).textContent();
  };
  const customerBefore = await customerBalance();
  await page.goto(invoiceUrl);
  await reactStarted(page);
  const balanceBefore = await balanceOf(page).textContent();
  await page.getByRole("button", { name: "Record payment" }).click();
  const dialog = page.getByRole("dialog", { name: "Record payment" });
  await expect(dialog.getByLabel("Amount")).toHaveValue(balanceBefore!.replace(/[$,]/g, ""));
  await expect(dialog.getByLabel("Received on")).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await dialog.getByLabel("Method").selectOption("CHECK");
  await dialog.getByLabel("Amount").fill("10.00");
  const note = `Check ${Date.now()}`;
  await dialog.getByLabel("Note (optional)").fill(note);
  await dialog.getByRole("button", { name: "Record $10.00" }).click();
  await expect(page.getByRole("status").getByText("The payment was recorded.")).toBeVisible();
  // #240: the note shows on the payment after saving.
  await expect(page.getByText(note)).toBeVisible();
  const cents = (text: string | null) => Math.round(Number(text!.replace(/[$,]/g, "")) * 100);
  const balance = balanceOf(page);
  await expect.poll(async () => cents(await balance.textContent())).toBe(cents(balanceBefore) - 1000);
  const after = await balance.textContent();

  // MVP-F9, done when 2: the list, the order and the customer show the new balance too.
  await page.goto("/t/alpha/invoices?view=open");
  await expect(row(page, /INV-1 /)).toContainText(after!);
  await page.goto(orderHref);
  await expect(balanceOf(page)).toHaveText(after!);
  expect(cents(await customerBalance())).toBe(cents(customerBefore) - 1000);
});

// MVP-F9, done when 3: an amount spread over three invoices has the right parts, and their sum is the payment.
test("a payment of a customer with several open invoices is spread over them, the oldest first", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/customers");
  await page
    .getByRole("link", { name: "Kim Moss" })
    .or(page.getByRole("button", { name: "Kim Moss" }))
    .first()
    .click();
  await page.getByRole("button", { name: "Record payment" }).click();
  const dialog = page.getByRole("dialog", { name: "Record payment" });
  const parts = dialog.getByRole("textbox", { name: /^Gets of INV-/ });
  await expect(parts.first()).toBeVisible();
  const count = await parts.count();
  expect(count).toBeGreaterThanOrEqual(2);
  const amount = await dialog.getByLabel("Amount").inputValue();
  const values = await parts.evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
  const sum = values.reduce((all, value) => all + Math.round(Number(value) * 100), 0);
  expect(sum).toBe(Math.round(Number(amount) * 100));

  // A smaller amount goes on the oldest due first.
  await dialog.getByLabel("Amount").fill("1.00");
  await expect(parts.first()).toHaveValue("1.00");
  await expect(parts.nth(1)).toHaveValue("0.00");
  // Changed parts that do not add up are refused before sending.
  await parts.nth(1).fill("5.00");
  await dialog.getByRole("button", { name: "Record $1.00" }).click();
  await expect(dialog.getByText(/^The parts add up to \$6\.00, not to the payment\.$/)).toBeVisible();
});

test("the payments list shows who took the money, marks money not on an invoice, and takes a payment back", async ({ page }) => {
  // Cash of an amount no other payment has, newest, so on the first page.
  const cents = 1000 + Math.floor(Math.random() * 9000);
  await freshRecord(page, "invoice", { customer: "Kim Moss", status: "PARTIALLY_PAID", cash: cents });
  await signIn(page, "Owner", "/t/alpha/payments");
  await expect(page.getByRole("heading", { name: "Payments", level: 1 })).toBeVisible();
  await expectNoAxeErrors(page);
  const cash = page.getByRole("row").filter({ hasText: "Cash" }).filter({ hasText: "Received" }).filter({ hasText: `$${(cents / 100).toFixed(2)}` });
  await cash.getByRole("button", { name: "Take back" }).click();
  const dialog = page.getByRole("dialog", { name: /^Take back \$/ });
  await expect(dialog.getByText("The whole amount is taken back. Its invoices are open again.")).toBeVisible();
  await dialog.getByRole("button", { name: "Take back" }).click();
  await expect(dialog.getByText("Fill this in.")).toBeVisible();
  await dialog.getByLabel("Reason").fill("The check bounced.");
  await dialog.getByRole("button", { name: "Take back" }).click();
  await expect(page.getByRole("row").filter({ hasText: "Failed" }).first()).toBeVisible();
});

test("operations sees payments without any button", async ({ page }) => {
  await signIn(page, "Operations", "/t/alpha/payments");
  await expect(page.getByRole("heading", { name: "Payments", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Take back" })).toHaveCount(0);
});
