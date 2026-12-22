import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { createCompany, signUpAndConfirm, uniqueCompanyName, uniqueEmail } from "./real";

// PILOT-B11.3 (#583) on the production build: a demo session in one browser takes nothing from a real login in another.
// Demo sessions touch sign-in and the session of every request, so this is part of the release gate (@release-gate).

test("@release-gate a real sign-in, a reload and a change work next to an open demo session", async ({ browser, page }) => {
  test.setTimeout(180_000);
  execFileSync("npx", ["tsx", "e2e/setup/demo-company.ts"], { stdio: ["ignore", "ignore", "inherit"] });

  // A visitor opens the demo as the owner, in a browser of their own.
  const visitorContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const visitor = await visitorContext.newPage();
  await visitor.goto("/demo");
  await visitor.getByRole("button", { name: "Look as the owner" }).click();
  await visitor.waitForURL(/\/t\/demo(\/|$)/);

  // A real person signs up, reloads and makes a change while the demo session is open.
  await signUpAndConfirm(page, uniqueEmail("next-to-demo"), "Rhea Real");
  const slug = await createCompany(page, uniqueCompanyName("Beside"));
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/t/${slug}(/|$)`));
  await page.getByRole("link", { name: "Continue with services" }).click();
  await page.getByRole("link", { name: "New service" }).first().click();
  await page.getByLabel("Name").fill("Gutter cleaning");
  await page.getByLabel("Minutes").fill("30");
  await page.getByLabel("Price").fill("95");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForURL(new RegExp(`/t/${slug}/settings/tax\\?from=start$`));

  // The visitor still looks at the demo company, and the real company stays closed to the demo session.
  await visitor.reload();
  await expect(visitor).toHaveURL(/\/t\/demo(\/|$)/);
  await visitor.goto(`/t/${slug}`);
  await expect(visitor.getByText(/This page could not be found|This no longer exists, or you have no access/)).toBeVisible();
  await visitorContext.close();
});
