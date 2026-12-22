import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, scrollsSideways, signIn } from "./helpers";

// PILOT-F7.D25, with the mock API: the choice of period and location at the top of the start page. A period changes the
// numbers and the list New leads opens, a reload keeps the choice, and a member with one location has nothing to choose.

/** The least size of a touch target on the phone, as docs/ui asks. */
const TOUCH_PX = 44;

for (const width of [1280, 390]) {
  test(`a period changes the numbers and stays after a reload, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "Operations", "/t/alpha");
    const choice = page.getByRole("navigation", { name: "Period and location" });
    await expect(choice.getByRole("link", { name: "This month" })).toHaveAttribute("aria-current", "true");
    await expect(choice.getByRole("combobox", { name: "Location" })).toHaveValue("");

    const leadsOf = async (period: string) => {
      await choice.getByRole("link", { name: period }).click();
      await expect(page.getByRole("region", { name: period, exact: true }).first()).toBeVisible();
      const card = page.getByRole("region", { name: period, exact: true }).first().getByRole("link", { name: /^New leads/ });
      return { href: await card.getAttribute("href") };
    };
    const week = await leadsOf("This week");
    await expect(page).toHaveURL(/\?period=week$/);
    const quarter = await leadsOf("This quarter");
    await expect(page).toHaveURL(/\?period=quarter$/);
    // New leads open the leads created in the chosen period, so the number and the list agree.
    expect(week.href).toMatch(/^\/t\/alpha\/leads\?view=list&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}&step=created$/);
    expect(quarter.href).not.toBe(week.href);

    // Without the address the member's saved choice comes back.
    await page.goto("/t/alpha");
    await expect(choice.getByRole("link", { name: "This quarter" })).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("region", { name: "This quarter", exact: true }).first()).toBeVisible();

    // A location: the address keeps it, and New leads say they are of all locations.
    await choice.getByRole("combobox", { name: "Location" }).selectOption({ label: "South" });
    await expect(page).toHaveURL(/\?period=quarter&location=/);
    await expect(page.getByText("New leads: all locations")).toBeVisible();

    expect(await scrollsSideways(page)).toBe(false);
    if (width < 1024) {
      for (const link of await choice.getByRole("link").all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(TOUCH_PX);
    }
    await expectNoAxeErrors(page);
  });
}

/** "$1,234.50" of an amount in cents, as the cards write money. */
const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

for (const width of [1280, 390]) {
  test(`Revenue opens the payments received in the chosen period and location, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "Operations", "/t/alpha");
    const choice = page.getByRole("navigation", { name: "Period and location" });

    /** Revenue of a period, and the sum of the list it opens: a table on a wide screen, a list of cards on the phone. */
    const revenueAndList = async (period: string, location: string | null = null) => {
      await page.goto("/t/alpha");
      await choice.getByRole("link", { name: period }).click();
      if (location) {
        await choice.getByRole("combobox", { name: "Location" }).selectOption({ label: location });
        await expect(page).toHaveURL(/location=/);
      }
      const revenue = page.getByRole("region", { name: period, exact: true }).first().getByRole("link", { name: /^Revenue/ });
      await expect(revenue).toBeVisible();
      const shown = (await revenue.textContent())!.match(/\$[\d,]+\.\d{2}/)![0];
      expect(await revenue.getAttribute("href")).toMatch(location ? /^\/t\/alpha\/payments\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}&location=[\w-]+$/ : /^\/t\/alpha\/payments\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/);
      await revenue.click();
      await expect(page.getByText(location ? new RegExp(`^Received at ${location} from `) : /^Received from \w+ \d+, \d{4} to \w+ \d+, \d{4}$/)).toBeVisible();
      const rows = width < 640 ? page.getByRole("list", { name: "Payments" }).getByRole("listitem") : page.getByRole("table", { name: "Payments" }).getByRole("row").filter({ has: page.getByRole("cell") });
      const empty = page.getByText("No payment was received on these days.");
      await expect(rows.first().or(empty)).toBeVisible();
      const texts = (await empty.isVisible()) ? [] : await rows.evaluateAll((all) => all.map((row) => row.textContent ?? ""));
      expect(texts.every((text) => /Received|Partly refunded/.test(text))).toBe(true);
      // Each payment counts less what was refunded of it, which the list writes under its amount.
      const cents = (text: string | undefined) => (text ? Math.round(Number(text.replace(/,/g, "")) * 100) : 0);
      const total = texts.reduce((sum, text) => sum + cents(text.match(/\$([\d,]+\.\d{2})/)![1]) - cents(text.match(/\$([\d,]+\.\d{2}) refunded/)?.[1]), 0);
      return { shown, listed: dollars(total) };
    };
    // The list holds what Revenue counts: the received payments of the days of the period add up to the number.
    for (const period of ["This week", "This quarter"]) {
      const { shown, listed } = await revenueAndList(period);
      expect(listed, period).toBe(shown);
    }
    expect(await scrollsSideways(page)).toBe(false);
    await expectNoAxeErrors(page);
    await page.getByRole("link", { name: "All payments" }).click();
    await expect(page).toHaveURL(/\/payments$/);
    await expect(page.getByText(/^Received from /)).toHaveCount(0);

    // At one location: the payments of that location, which add up to its Revenue.
    const south = await revenueAndList("This quarter", "South");
    expect(south.listed).toBe(south.shown);
  });
}

test("a member with one location sees the periods but no location to choose", async ({ page }) => {
  await signIn(page, "Operations", "/t/alpha", "South");
  const choice = page.getByRole("navigation", { name: "Period and location" });
  await expect(choice.getByRole("link", { name: "This month" })).toBeVisible();
  await expect(choice.getByRole("combobox")).toHaveCount(0);
});
