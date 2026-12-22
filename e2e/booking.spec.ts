import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, scrollsSideways, signIn } from "./helpers";

// PILOT-F8.6 (#457), with the mock API: Settings → Booking rules keeps the rule for late cancelling and shows what the
// customer reads, and the cancel dialog asks whether to charge the fee. SO-39 has a visit on the next weekday and SO-40
// one in two weeks; no other test reads them (src/mocks/orders.ts). The rule is shared by the whole mock, so the tests
// run in turn and the last one puts the start value back.

const BOOKING = "/t/alpha/settings/booking";

test.describe.configure({ mode: "serial" });

const customerReads = (page: Page) => page.locator("main blockquote");

async function openCancel(page: Page, number: string) {
  await signIn(page, "Owner", "/t/alpha/orders?view=all");
  await page.getByRole("button", { name: number, exact: true }).click();
  await page.locator("main").getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: /Cancel order/ }).click();
  return page.getByRole("dialog", { name: `Cancel order ${number}` });
}

test("the owner sets a fee for cancelling less than a week before the visit, and sees what the customer reads", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha");
  await page.getByRole("navigation", { name: "Main menu" }).getByRole("link", { name: "Booking rules" }).click();
  await expect(page).toHaveURL(new RegExp(`${BOOKING}$`));
  await expect(page.getByRole("heading", { name: "Booking rules", level: 1 })).toBeVisible();
  await expect(page.getByRole("radio", { name: /^We decide each time/ })).toBeChecked();
  await expect(customerReads(page)).toHaveText("You can cancel at no cost until June 11, 10:00. After that, please ask us.");
  await expectNoAxeErrors(page);

  await page.getByRole("radio", { name: /^The fee is charged/ }).check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Enter a fee above zero, or choose another rule.")).toBeVisible();

  await page.getByLabel(/^Late is less than/).fill("168");
  await page.getByRole("textbox", { name: /^Fee/ }).fill("50");
  await expect(customerReads(page)).toHaveText("You can cancel at no cost until June 5, 10:00. After that, a late cancellation fee of $50.00 is charged.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").getByText("Booking rules saved")).toBeVisible();

  await page.reload();
  await expect(page.getByLabel(/^Late is less than/)).toHaveValue("168");
  await expect(page.getByRole("radio", { name: /^The fee is charged/ })).toBeChecked();
  await expect(page.getByRole("textbox", { name: /^Fee/ })).toHaveValue("50.00");
});

test("a late cancellation by the customer asks to charge the fee, and one in time does not", async ({ page }) => {
  const late = await openCancel(page, "SO-39");
  const charge = late.getByRole("checkbox", { name: "Charge the late cancellation fee of $50.00" });
  await expect(charge).toBeChecked();
  await expect(late.getByText(/so this cancellation is late\. Your rule: the fee is charged\./)).toBeVisible();
  await expectNoAxeErrors(page);
  await late.getByLabel("Who cancels?").selectOption({ label: "We do" });
  await expect(charge).toHaveCount(0);
  await late.getByLabel("Who cancels?").selectOption({ label: "The customer" });
  await late.getByRole("button", { name: "Cancel order" }).click();
  await expect(late).toHaveCount(0);
  await expect(page.locator("main").getByText("Cancelled", { exact: true }).first()).toBeVisible();

  const inTime = await openCancel(page, "SO-40");
  await expect(inTime.getByText("This is cancelled too")).toBeVisible();
  await expect(inTime.getByRole("checkbox")).toHaveCount(0);
  await inTime.getByRole("button", { name: "Keep order" }).click();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the booking rules fit the screen, and the start rule is saved back", async ({ page }) => {
    await signIn(page, "Owner", BOOKING);
    await expect(page.getByRole("heading", { name: "Booking rules", level: 1 })).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);
    await expectNoAxeErrors(page);
    await page.getByLabel(/^Late is less than/).fill("24");
    await page.getByRole("radio", { name: /^We decide each time/ }).check();
    await page.getByRole("textbox", { name: /^Fee/ }).fill("");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status").getByText("Booking rules saved")).toBeVisible();
  });
});

test("Operations has no booking rules", async ({ page }) => {
  await signIn(page, "Operations", "/t/alpha/settings/tax");
  await expect(page.getByRole("link", { name: "Booking rules" })).toHaveCount(0);
  const answer = await page.goto(BOOKING);
  expect(answer?.status()).toBe(404);
});
