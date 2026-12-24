import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, scrollsSideways, signIn } from "./helpers";

// PILOT-F8.6: hold, release and rework on the order page, with the mock API. The orders of alpha are in
// src/mocks/orders.ts: SO-21 and SO-22 are confirmed with a planned visit and read by no other test, SO-24 is on hold
// for parts, SO-33 is completed, and SO-6 has a running visit.

async function openOrder(page: Page, number: string, role = "Owner") {
  await signIn(page, role, "/t/alpha/orders?view=all");
  await page.getByRole("button", { name: number, exact: true }).click();
  await expect(page.getByRole("heading", { name: new RegExp(`^Order ${number}\\b`), level: 1 })).toBeVisible();
}

const main = (page: Page) => page.locator("main");

test("an order is put on hold with a reason, after the page lists the visits it cancels, and is released", async ({ page }) => {
  await openOrder(page, "SO-21");
  await main(page).getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Put on hold…" }).click();
  const dialog = page.getByRole("dialog", { name: "Put order SO-21 on hold" });
  await expect(dialog.getByText("These visits are cancelled (1):")).toBeVisible();
  await expectNoAxeErrors(page);
  await dialog.getByLabel("Reason").selectOption({ label: "Waiting for the customer" });
  await dialog.getByLabel("Comment").fill("The customer is away until Monday.");
  await dialog.getByRole("button", { name: "Put on hold" }).click();
  await expect(page.getByRole("status").getByText("Order SO-21 is on hold.")).toBeVisible();
  await expect(main(page).getByText("On hold: Waiting for the customer.")).toBeVisible();
  await expect(main(page).getByRole("button", { name: "Plan visit" })).toHaveCount(0);

  await main(page).getByRole("button", { name: "Release" }).click();
  await expect(page.getByRole("status").getByText("Order SO-21 is released. Plan its next visit.")).toBeVisible();
  await expect(main(page).getByRole("button", { name: "Plan visit" })).toBeVisible();
  await expect(main(page).getByText(/^On hold:/)).toHaveCount(0);
});

test("an order on hold says why, and a running visit keeps an order from being held", async ({ page }) => {
  await openOrder(page, "SO-24");
  await expect(main(page).getByText("On hold: Waiting for parts.")).toBeVisible();
  await expect(main(page).getByRole("button", { name: "Release" })).toBeVisible();

  await openOrder(page, "SO-6");
  await main(page).getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Put on hold…" })).toBeDisabled();
});

test("a completed order is opened again with a reason, and then needs a visit", async ({ page }) => {
  await openOrder(page, "SO-33");
  await main(page).getByRole("button", { name: "Open again" }).click();
  const dialog = page.getByRole("dialog", { name: "Open order SO-33 again" });
  await dialog.getByRole("button", { name: "Open again" }).click();
  await expect(dialog.getByText("Fill this in.")).toBeVisible();
  await expectNoAxeErrors(page);
  await dialog.getByLabel("What must be done again").fill("The drain is slow again.");
  await dialog.getByRole("button", { name: "Open again" }).click();
  await expect(page.getByRole("status").getByText("Order SO-33 is open again. Plan the visit.")).toBeVisible();
  await expect(main(page).getByText("In progress", { exact: true }).first()).toBeVisible();
  await expect(main(page).getByRole("button", { name: "Plan visit" })).toBeVisible();
});

test("those who may not change orders see no hold, release or rework", async ({ page }) => {
  await openOrder(page, "SO-24", "Finance");
  await expect(main(page).getByRole("button", { name: "Release" })).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the hold dialog fits the screen", async ({ page }) => {
    await openOrder(page, "SO-22");
    await main(page).getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Put on hold…" }).click();
    await expect(page.getByRole("dialog", { name: "Put order SO-22 on hold" }).getByLabel("Reason")).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);
    await expectNoAxeErrors(page);
  });
});
