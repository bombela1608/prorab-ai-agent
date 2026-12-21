import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { createCompany, signUpAndConfirm, uniqueCompanyName, uniqueEmail } from "./real";

// The session of a member on the production build with its strict Content-Security-Policy: it stays through reloads and
// moves between pages, and a saved session (a browser that was closed, or the stored login of the QA tests) still opens
// the pages after a release. Nothing goes to production unless these pass (@release-gate).

/** The pages of a company that the walk opens from the menu, by the name of the link and of the page. */
const PAGES = ["Customers", "Orders", "Invoices"];
/** A pause longer than the step after which the last use is saved, and one just short of the idle limit of 12 hours. */
const PAUSES_MINUTES = [6, 11 * 60];

async function expectSignedInOn(page: Page, slug: string, heading: string) {
  await expect(page).toHaveURL(new RegExp(`/t/${slug}(/|$)`));
  await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
}

/** Moves the last use of the login's sessions back, as if nobody had used it for this long. */
function age(email: string, minutes: number) {
  execFileSync("npx", ["tsx", "e2e/setup/age-session.ts", email, String(minutes)], { encoding: "utf8" });
}

test("@release-gate a member stays signed in through reloads and across the pages of the company", async ({ page }) => {
  test.setTimeout(120_000);
  const email = uniqueEmail("gate");
  await signUpAndConfirm(page, email, "Gail Gate");
  const slug = await createCompany(page, uniqueCompanyName("Session"));
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/t/${slug}(/|$)`));
  for (const name of PAGES) {
    // Through the menu, as a person moves: the scripts of the page must run under the policy.
    await page.getByRole("link", { name, exact: true }).first().click();
    await expectSignedInOn(page, slug, name);
    await page.reload();
    await expectSignedInOn(page, slug, name);
  }
});

test("@release-gate a saved session still opens the pages after a release and a pause", async ({ browser, page }) => {
  test.setTimeout(120_000);
  const email = uniqueEmail("saved");
  await signUpAndConfirm(page, email, "Stas Saved");
  const slug = await createCompany(page, uniqueCompanyName("Saved"));
  // The login as the QA tests keep it: the cookies of the browser, used later by another one.
  const saved = await page.context().storageState();
  await page.context().close();
  for (const minutes of PAUSES_MINUTES) {
    age(email, minutes);
    const context = await browser.newContext({ storageState: saved });
    const later = await context.newPage();
    for (const name of PAGES) {
      await later.goto(`/t/${slug}/${name.toLowerCase()}`);
      await expectSignedInOn(later, slug, name);
    }
    await context.close();
  }
});
