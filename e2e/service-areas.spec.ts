import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F8.3, part 2: the postal codes a location serves, on /settings/locations with the mock API (#454). North of
// alpha serves 90012, 90013 and 90014 (src/mocks/service-areas.ts); South lists none.

const codes = (page: Page) => page.getByRole("textbox", { name: "Postal codes" });
const list = (page: Page) => page.getByRole("list", { name: "Postal codes to save" });

async function openSouth(page: Page) {
  await signIn(page, "Owner", "/t/alpha/settings/locations");
  await page.getByRole("navigation", { name: "Locations" }).getByRole("link", { name: /South/ }).click();
  await expect(page).toHaveURL(/location=/);
  await expect(page.getByRole("textbox", { name: "Name", exact: true }).first()).toHaveValue("South");
}

test("an owner pastes postal codes, sees the wrong ones marked, fixes them and saves", async ({ page }) => {
  await openSouth(page);
  await expect(page.getByText("No postal codes listed.")).toBeVisible();
  await codes(page).fill("90012, 9080\n90802-1234");
  await expect(page.getByText("Postal codes: 3. Marked: 3.")).toBeVisible();
  await expect(list(page)).toContainText("is listed by North already.");
  await expect(list(page)).toContainText("lists one block only. Use the five digits: 90802.");
  await expectNoAxeErrors(page);
  await page.getByRole("button", { name: "Save postal codes" }).click();
  await expect(page.getByText("Correct or remove the marked postal codes.")).toBeVisible();

  await codes(page).fill("90802 90803 90804");
  await expect(page.getByText("Postal codes: 3.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save postal codes" }).click();
  await expect(page.getByText("The postal codes of South are saved.")).toBeVisible();
  await page.reload();
  await expect(list(page)).toContainText("90804");
});

test("on a phone the marked codes fit the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSouth(page);
  await codes(page).fill("A123456789012345678901234567890, 9080");
  await expect(page.getByText("Postal codes: 2. Marked: 2.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
