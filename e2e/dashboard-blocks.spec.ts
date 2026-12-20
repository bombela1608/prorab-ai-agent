import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F7, the blocks of the dashboard below the numbers, with the mock API (MOCK_API=1), at the two widths of the
// product. Operations sees the dashboard at once; the owner of alpha still has the steps of the setup.

for (const width of [1280, 390]) {
  test(`the block Unpaid invoices lists open invoices that open their invoice, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "Operations", "/t/alpha");
    const block = page.getByRole("region", { name: "Unpaid invoices" });
    await expect(block).toBeVisible();
    const rows = block.getByRole("link", { name: /INV|·/ });
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeLessThanOrEqual(5);
    await expect(rows.first()).toHaveAttribute("href", /\/t\/alpha\/invoices\/[^/]+$/);
    // Nothing is wider than the screen.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expectNoAxeErrors(page);
  });
}

for (const width of [1280, 390]) {
  test(`the block Recent payments lists payments that open what they paid, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "Operations", "/t/alpha");
    const block = page.getByRole("region", { name: "Recent payments" });
    await expect(block).toBeVisible();
    const rows = block.getByRole("listitem");
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeLessThanOrEqual(5);
    await expect(rows.first().getByRole("link")).toHaveAttribute("href", /\/t\/alpha\/(invoices|orders|customers)\/[^/]+$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expectNoAxeErrors(page);
  });
}

for (const width of [1280, 390]) {
  test(`the block Activity lists the newest changes with who and when, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "Operations", "/t/alpha");
    const block = page.getByRole("region", { name: "Activity" });
    await expect(block).toBeVisible();
    const rows = block.getByRole("listitem");
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeLessThanOrEqual(10);
    await expect(rows.first()).toContainText(" · ");
    const link = block.getByRole("link").first();
    await expect(link).toHaveAttribute("href", /\/t\/alpha\/(leads|orders|invoices)\//);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expectNoAxeErrors(page);
  });
}
