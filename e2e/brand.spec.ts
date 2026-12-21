import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F4, the brand page (#423), with the mock API (src/mocks/branding.ts): name, logo and main color with a preview
// whose text turns dark on a light color, the refusals of a wrong logo, and the menu entry for those who manage the company.

const BRAND = "/t/alpha/settings/brand";
/** The first bytes of a PNG picture, enough for the check of its type. */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1]);

test.describe.configure({ mode: "serial" });

const preview = (page: import("@playwright/test").Page) => page.getByTestId("brand-preview");

test("the owner saves a name, a logo and a light color, and the preview text turns dark", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha");
  await page.getByRole("navigation", { name: "Main menu" }).getByRole("link", { name: "Brand" }).click();
  await expect(page).toHaveURL(new RegExp(`${BRAND}$`));
  await expect(page.getByRole("heading", { name: "Brand", level: 1 })).toBeVisible();

  await page.getByLabel("Name for customers").fill("Alpha Plumbing & Drains");
  await expect(preview(page).getByText("Alpha Plumbing & Drains")).toBeVisible();
  await page.getByLabel("Choose a logo").setInputFiles({ name: "alpha-logo.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByText("alpha-logo.png was added.")).toBeVisible();
  await expect(preview(page).getByRole("img", { name: "Logo of Alpha Plumbing & Drains" })).toBeVisible();

  await page.getByRole("textbox", { name: /^Main color/ }).fill("#1f3a93");
  await expect(preview(page).locator("[data-text]").first()).toHaveAttribute("data-text", "light");
  await page.getByRole("textbox", { name: /^Main color/ }).fill("#ffd43b");
  await expect(preview(page).locator("[data-text]").first()).toHaveAttribute("data-text", "dark");
  await expectNoAxeErrors(page);

  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The brand is saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Name for customers")).toHaveValue("Alpha Plumbing & Drains");
  await expect(page.getByRole("textbox", { name: /^Main color/ })).toHaveValue("#FFD43B");
  await expect(page.getByText("alpha-logo.png")).toBeVisible();
});

test("a file that is not a PNG picture is refused, and the logo can be removed", async ({ page }) => {
  await signIn(page, "Owner", BRAND);
  // The picker offers PNG and JPEG only; a PDF is refused before it is sent.
  await page.getByLabel(/Choose (another|a) logo/).setInputFiles({ name: "logo.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await expect(page.getByText("logo.pdf was not added: This type of file is not allowed.")).toBeVisible();
  // A file named PNG whose content is not a picture is refused by the server on save.
  await page.getByLabel(/Choose (another|a) logo/).setInputFiles({ name: "fake.png", mimeType: "image/png", buffer: Buffer.from("not a picture at all") });
  await expect(page.getByText("fake.png was added.")).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The file content does not match its type. Use a PNG or JPEG picture.")).toBeVisible();

  await page.getByRole("button", { name: "Remove logo" }).click();
  await expect(page.getByText("No logo. Customers see the name only.")).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The brand is saved.")).toBeVisible();
  await expect(preview(page).getByRole("img")).toHaveCount(0);
});

test("an empty name is refused, and Operations has no Brand page", async ({ page }) => {
  await signIn(page, "Owner", BRAND);
  await page.getByLabel("Name for customers").fill("   ");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Fill this in.")).toBeVisible();

  await signIn(page, "Operations", "/t/alpha/settings/tax");
  await expect(page.getByRole("link", { name: "Brand" })).toHaveCount(0);
  const answer = await page.goto(BRAND);
  expect(answer?.status()).toBe(404);
});
