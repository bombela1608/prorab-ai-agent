import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { createCompany, signUpAndConfirm, uniqueCompanyName, uniqueEmail } from "./real";

// Saving a location on the production build, with its strict Content-Security-Policy (#378). On production the Save of
// a location and "Continue with the address" of Get started stopped without a word: the client check refused a stored
// value of the opening hours that the form shows no input for. The postal codes a location serves are saved on the same
// page (PILOT-F8.3, #454). These tests gate each release (@release-gate).

/** Writes a stored value the way an older version could have, as the owner of the schema: the API refuses such values. */
async function storeHours(slug: string, hours: unknown) {
  process.loadEnvFile(".env.local");
  const client = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await client.connect();
  try {
    await client.query("UPDATE location SET business_hours = $2::jsonb WHERE tenant_id = (SELECT id FROM tenant WHERE slug = $1)", [slug, JSON.stringify(hours)]);
  } finally {
    await client.end();
  }
}

/** Collects what the browser reports, so a refused script or a crash fails the test with its reason. */
function watch(page: Page) {
  const problems: string[] = [];
  page.on("console", (message) => message.type() === "error" && problems.push(`console: ${message.text()}`));
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  return problems;
}

test("@release-gate an owner saves a location from Get started and in the settings, also with hours stored in an older shape", async ({ page }) => {
  test.setTimeout(180_000);
  const problems = watch(page);
  await signUpAndConfirm(page, uniqueEmail("locations"), "Lou Locations");
  const slug = await createCompany(page, uniqueCompanyName("Locations"));
  // Sunday stored as null, not as an empty list: the form has no input for it.
  await storeHours(slug, { weekly: { mon: [{ from: "09:00", to: "17:00" }], tue: [], wed: [], thu: [], fri: [], sat: [], sun: null }, exceptions: [] });

  // Get started → the address step → Save leads back to Get started.
  await page.goto(`/t/${slug}`);
  await page.getByRole("list", { name: "Get started" }).getByRole("link", { name: /Address and opening hours/ }).click();
  await expect(page.getByLabel("Street and number")).toHaveValue("1 Pine St");
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Main office");
  await page.getByRole("button", { name: "Save", exact: true }).last().click();
  await expect(page).toHaveURL(new RegExp(`/t/${slug}$`));

  // The settings: change the location, then add one.
  await page.goto(`/t/${slug}/settings/locations`);
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Main yard");
  await page.getByRole("button", { name: "Save", exact: true }).last().click();
  await expect(page.getByText("Main yard is saved.")).toBeVisible();

  // The postal codes of the location: wrong ones are marked and block the save until they are fixed.
  const codes = page.getByRole("textbox", { name: "Postal codes" });
  await codes.fill("98101, 9810\n98102-1234");
  await page.getByRole("button", { name: "Save postal codes" }).click();
  await expect(page.getByText("Correct or remove the marked postal codes.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Postal codes to save" })).toContainText("lists one block only. Use the five digits: 98102.");
  await codes.fill("98101, 98102\n98103");
  await page.getByRole("button", { name: "Save postal codes" }).click();
  await expect(page.getByText("The postal codes of Main yard are saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("list", { name: "Postal codes to save" })).toContainText("98103");
  // On a phone the list fits the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 800 });
  // The location still saves with its postal codes listed.
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Main yard north");
  await page.getByRole("button", { name: "Save", exact: true }).last().click();
  await expect(page.getByText("Main yard north is saved.")).toBeVisible();

  await page.goto(`/t/${slug}/settings/locations?location=new`);
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Second yard");
  await page.getByLabel("Street and number").fill("2 Oak St");
  await page.getByLabel("City").fill("Boston");
  await page.getByLabel("State or region").fill("MA");
  await page.getByLabel("Postal code", { exact: true }).fill("02102");
  await page.getByRole("button", { name: "Save", exact: true }).last().click();
  await expect(page.getByText("Second yard is added.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Locations" })).toContainText("Second yard");
  expect(problems).toEqual([]);
});
