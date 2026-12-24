import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// Settings → Channels, Customer messages, with the mock API: the switches of `messages.send` (#667) and `receipts.send`
// (#656) are off by default, say that turning them on reaches real customers, and only the owner switches them.

const CHANNELS = "/t/alpha/settings/channels";
const WIDTHS = [1280, 390];
const PHONE_HEIGHT = 844;
const DESKTOP_HEIGHT = 900;
/** The answer of a change through GraphQL: a POST with an Idempotency-Key. */
const saved = (page: Page) => page.waitForResponse((response) => response.request().method() === "POST" && Boolean(response.request().headers()["idempotency-key"]));

for (const width of WIDTHS) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: width < WIDTHS[0] ? PHONE_HEIGHT : DESKTOP_HEIGHT } });

    test("the owner sees both switches off with their warning, turns one on and off again", async ({ page }) => {
      await signIn(page, "Owner", CHANNELS);
      const section = page.getByRole("region", { name: "Customer messages" });
      await expect(section.getByText("Invoices and quotes that you send always go to your customers.")).toBeVisible();
      const messages = section.getByRole("article", { name: "Emails and texts to customers" });
      const receipts = section.getByRole("article", { name: "Receipts of payments" });
      const messagesSwitch = messages.getByRole("switch", { name: "Emails and texts to customers" });
      const receiptsSwitch = receipts.getByRole("switch", { name: "Receipts of payments" });
      // A retry starts where the failed try stopped, since the mock keeps its state: off first.
      for (const toggle of [messagesSwitch, receiptsSwitch]) {
        if (await toggle.isChecked()) {
          await Promise.all([saved(page), toggle.uncheck({ force: true })]);
          await page.reload();
        }
      }
      await expect(messagesSwitch).not.toBeChecked();
      await expect(receiptsSwitch).not.toBeChecked();
      await expect(messages).toContainText("Off: no visit message or reminder goes to any customer. Invoices and quotes you send still go out.");
      await expect(receipts).toContainText("Off: receipts are made and kept, but none is emailed to a customer.");
      await expectNoAxeErrors(page);

      await Promise.all([saved(page), receiptsSwitch.check({ force: true })]);
      await expect(page.getByRole("status").getByText("Receipts of payments: on. Real customers now get these messages.").first()).toBeVisible();
      await expect(receipts).toContainText("On: every customer who pays gets their receipt by email.");
      await page.reload();
      await expect(receiptsSwitch).toBeChecked();
      await expect(messagesSwitch).not.toBeChecked();
      await Promise.all([saved(page), receiptsSwitch.uncheck({ force: true })]);
      await page.reload();
      await expect(receiptsSwitch).not.toBeChecked();
    });

    test("an admin reads whether they are on, but only the owner can switch them", async ({ page }) => {
      await signIn(page, "Admin", CHANNELS);
      const section = page.getByRole("region", { name: "Customer messages" });
      await expect(section.getByText("Only the owner can turn customer messages on or off.")).toBeVisible();
      await expect(section.getByRole("switch")).toHaveCount(0);
      await expect(section.getByText(/Emails and texts to customers (on|off)/)).toBeVisible();
      // The reminders stay the admin's to switch.
      await expect(page.getByRole("switch", { name: "Visit reminders" })).toBeVisible();
      await expectNoAxeErrors(page);
    });
  });
}
