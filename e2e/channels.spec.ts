import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F7, Messages, with the mock API: Settings → Channels shows the number and mailbox, says that messages go by
// email until the number is registered, and switches the reminders of visits and invoices separately.

const CHANNELS = "/t/alpha/settings/channels";

test("the owner switches invoice reminders off and on, and sees each message in both languages", async ({ page }) => {
  await signIn(page, "Owner", CHANNELS);
  await expect(page.getByRole("heading", { name: "Channels", level: 1 })).toBeVisible();
  await expect(page.getByText("Until the number is registered with the carriers, messages go by email.")).toBeVisible();
  const invoices = page.getByRole("article", { name: "Invoice reminders" });
  await expect(invoices.getByText("3 days before the due date, on it, and 3, 7 and 14 days after.")).toBeVisible();
  await expect(invoices.getByRole("figure").filter({ hasText: "Example in Spanish" })).toContainText("La factura INV-1042 por $180.00 vence el 10 de marzo.");
  await expectNoAxeErrors(page);

  const invoiceSwitch = invoices.getByRole("switch", { name: "Invoice reminders" });
  const visitSwitch = page.getByRole("article", { name: "Visit reminders" }).getByRole("switch", { name: "Visit reminders" });
  await expect(invoiceSwitch).toBeChecked();
  await invoiceSwitch.uncheck({ force: true });
  await expect(page.getByRole("status").getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(invoiceSwitch).not.toBeChecked();
  await expect(visitSwitch).toBeChecked();
  await invoiceSwitch.check({ force: true });
  await expect(page.getByRole("status").getByText("Saved.").first()).toBeVisible();
  await page.reload();
  await expect(invoiceSwitch).toBeChecked();
});

test("operations sees the channels and the reminders, but cannot switch them", async ({ page }) => {
  await signIn(page, "Operations", CHANNELS);
  await expect(page.getByText("Only an owner or admin can switch reminders.")).toBeVisible();
  await expect(page.getByRole("switch")).toHaveCount(0);
  await expect(page.getByText(/Invoice reminders (on|off)/)).toBeVisible();
});
