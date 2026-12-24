import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, freshRecord, scrollsSideways, signIn } from "./helpers";

// PILOT-F5 part 2, with the mock API: money given back on the pages. A refund from the invoice, seen on the payment with
// its credit note; a credit note of a paid invoice that becomes credit of the customer; and "Will not be paid". Each
// test makes its own invoice with freshRecord, so a retry finds it as it was.

for (const width of [1280, 390]) {
  test(`a refund from the invoice shows its credit note and on the payment, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const invoice = await freshRecord(page, "invoice", { status: "PAID" });
    await signIn(page, "Owner", `/t/alpha/invoices/${invoice.id}`);
    const payments = page.getByRole("region", { name: "Payments" });
    await payments.getByRole("button", { name: "Refund" }).click();

    const dialog = page.getByRole("dialog", { name: /^Refund to / });
    await dialog.getByLabel("Amount").fill("10");
    await dialog.getByLabel(/^Reason/).fill("One window was not cleaned");
    // Before the last click the person sees what the customer owes afterwards, for both answers.
    await expect(dialog.getByText("A credit note of $10.00 is made. Balance afterwards: $0.00")).toBeVisible();
    await expect(dialog.getByText("Balance afterwards: $10.00")).toBeVisible();
    await expectNoAxeErrors(page);
    await dialog.getByRole("button", { name: "Refund $10.00" }).click();
    await expect(page.getByText("The refund was recorded.")).toBeVisible();

    const notes = page.getByRole("region", { name: "Credit notes" });
    await expect(notes.getByText(/^CN-\d+$/)).toBeVisible();
    await expect(notes.getByText("−$10.00")).toBeVisible();
    await expect(notes.getByText("One window was not cleaned")).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);

    // The payment shows the refund, what it came from and that it is done.
    await payments.getByRole("link").first().click();
    await expect(page.getByRole("heading", { name: /^Payment of \$/, level: 1 })).toBeVisible();
    const refunds = page.getByRole("region", { name: "Refunds" });
    await expect(refunds.getByText("$10.00", { exact: true })).toBeVisible();
    await expect(refunds.getByText("Done")).toBeVisible();
    await expect(refunds.getByText(/credit note CN-\d+/)).toBeVisible();
    await expect(page.getByText("$10.00", { exact: true }).first()).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);
    await expectNoAxeErrors(page);
  });
}

test("a refund on the payment page that the customer still owes opens the invoice again", async ({ page }) => {
  const invoice = await freshRecord(page, "invoice", { status: "PAID" });
  await signIn(page, "Owner", `/t/alpha/payments/${invoice.paymentId}`);
  await expect(page.getByRole("region", { name: "Refunds" }).getByText("Nothing was given back of this payment.")).toBeVisible();
  await page.getByRole("button", { name: `Refund ${invoice.number}` }).click();
  const dialog = page.getByRole("dialog", { name: /^Refund to / });
  await dialog.getByLabel("Amount").fill("15");
  await dialog.getByLabel(/^Reason/).fill("Charged twice for parking");
  await dialog.getByRole("radio", { name: /^Yes/ }).check();
  await dialog.getByRole("button", { name: "Refund $15.00" }).click();
  await expect(page.getByText("The refund was recorded.")).toBeVisible();
  const invoices = page.getByRole("region", { name: "Invoices" });
  // The customer owes the amount again: the invoice is no longer paid, and its balance is the amount.
  await expect(invoices).toContainText("Balance now: $15.00");
  await expect(invoices).toContainText("Partly paid");
  await expect(page.getByRole("region", { name: "Refunds" }).getByText("Charged twice for parking")).toBeVisible();
});

test("a credit note of a paid invoice becomes credit on the customer page", async ({ page }) => {
  const invoice = await freshRecord(page, "invoice", { status: "PAID" });
  await signIn(page, "Owner", `/t/alpha/invoices/${invoice.id}`);
  await page.getByRole("button", { name: "Credit note" }).click();
  const dialog = page.getByRole("dialog", { name: `Credit note for ${invoice.number}` });
  await dialog.getByLabel(/^Amount/).fill("20");
  await dialog.getByLabel(/^Reason/).fill("Discount promised on the phone");
  await dialog.getByRole("button", { name: "Issue credit note" }).click();
  await expect(page.getByText("The credit note was issued.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Credit notes" }).getByText("Discount promised on the phone")).toBeVisible();

  await page.getByRole("link", { name: "Kim Moss" }).first().click();
  const credit = page.getByRole("group", { name: "Credit" });
  await expect(credit).toContainText(/\$\d/);
  await expect(credit).toContainText("A refund gives it back first.");
});

test("Will not be paid asks for a reason and ends the invoice", async ({ page }) => {
  const invoice = await freshRecord(page, "invoice", { status: "OPEN" });
  await signIn(page, "Owner", `/t/alpha/invoices/${invoice.id}`);
  await page.getByRole("button", { name: "Will not be paid" }).click();
  const dialog = page.getByRole("dialog", { name: `Will ${invoice.number} not be paid?` });
  await dialog.getByLabel(/^Reason/).fill("The company closed");
  await dialog.getByRole("button", { name: "Will not be paid" }).click();
  await expect(page.getByText("The invoice will not be paid.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Will not be paid" })).toHaveCount(0);
});

test("operations sees refunds and credit notes but cannot make them", async ({ page }) => {
  const invoice = await freshRecord(page, "invoice", { status: "PAID" });
  await signIn(page, "Operations", `/t/alpha/invoices/${invoice.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refund" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Credit note" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Will not be paid" })).toHaveCount(0);
});
