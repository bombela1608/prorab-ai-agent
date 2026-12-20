import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, scrollsSideways, signIn } from "./helpers";

// PILOT-F7.D2, with the mock API (src/mocks/dashboard.ts): the numbers of the start page, each a link to its list, with
// a trend in words, at the width of an office screen and of a phone. Operations reads the numbers and has no setup list.

for (const width of [1280, 390]) {
  test(`the start page shows the numbers of this month as cards that open their lists, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "Operations", "/t/alpha");
    const numbers = page.getByRole("region", { name: "This month" });
    await expect(numbers).toBeVisible();
    for (const [label, list] of [
      ["Active orders", "/t/alpha/orders"],
      ["New leads", "/t/alpha/leads"],
    ]) {
      const card = numbers.getByRole("link", { name: new RegExp(`^${label}`) });
      await expect(card).toBeVisible();
      await expect(card).toHaveAttribute("href", list);
    }
    // Each card is as wide as its column: two columns on a phone, four on a wide screen.
    const boxes = await numbers.getByRole("link").evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().top)));
    const rows = new Set(boxes).size;
    expect(rows).toBe(width >= 1024 ? 1 : Math.ceil(boxes.length / 2));
    expect(await scrollsSideways(page)).toBe(false);
    await expect(page.getByRole("heading", { level: 1, name: /^Today, / })).toBeVisible();

    // PILOT-F7.D3: revenue by week, this week shown first; a tap on another bar shows its value, and a table the same.
    const revenue = page.getByRole("region", { name: "Revenue by week" });
    await expect(revenue.getByRole("status")).toContainText("(This week)");
    const bars = revenue.getByRole("img", { name: /^Week of / });
    await expect(bars).toHaveCount(8);
    await bars.first().focus();
    await expect(revenue.getByRole("status")).not.toContainText("(This week)");
    await revenue.getByText("Show as table").click();
    await expect(revenue.getByRole("table", { name: "Revenue by week" }).getByRole("row")).toHaveCount(9);

    // PILOT-F7.D6: leads by stage, a row per stage with its count and share in words, each opening the list of its stage.
    const stages = page.getByRole("region", { name: "Leads by stage" });
    const rowsOfStages = stages.getByRole("link", { name: / \d+ leads?\s*· \d+%$/ });
    expect(await rowsOfStages.count()).toBeGreaterThan(1);
    for (const href of await rowsOfStages.evaluateAll((links) => links.map((link) => link.getAttribute("href")))) expect(href).toMatch(/^\/t\/alpha\/leads\?view=list&stage=[^&]+$/);
    await stages.getByText("Show as table").click();
    await expect(stages.getByRole("table", { name: "Leads by stage" }).getByRole("row")).toHaveCount((await rowsOfStages.count()) + 1);
    expect(await scrollsSideways(page)).toBe(false);

    // PILOT-F7.D5: the visits of each day of this week, today named; a bar opens the calendar on its day.
    const week = page.getByRole("region", { name: "Visits this week" });
    await expect(week.getByRole("link", { name: /visits?$/ })).toHaveCount(7);
    const today = week.getByRole("link", { name: /, Today: / });
    await expect(today).toHaveAttribute("href", /^\/t\/alpha\/calendar\?day=\d{4}-\d{2}-\d{2}$/);
    await today.click();
    await expect(page).toHaveURL(/\/t\/alpha\/calendar\?day=/);
    if (width === 1280) await expectNoAxeErrors(page);
  });
}

// PILOT-F7.D6: the count of a stage equals the leads list it opens.
test("a stage of leads by stage opens the list of its leads, as many as it says", async ({ page }) => {
  await signIn(page, "Operations", "/t/alpha");
  const row = page.getByRole("region", { name: "Leads by stage" }).getByRole("link", { name: / [1-9]\d* leads?\s*· \d+%$/ }).first();
  const count = Number((await row.innerText()).match(/(\d+) leads?/)![1]);
  await row.click();
  await expect(page).toHaveURL(/\/t\/alpha\/leads\?view=list&stage=/);
  await expect(page.getByRole("table").getByRole("row")).toHaveCount(count + 1);
});

// PILOT-F7.D15 (#525): "Quotes with customers" shows sent quotes with their words, or its empty state, on an office
// screen and on a phone, without scrolling sideways.
for (const width of [1280, 390]) {
  test(`the block Quotes with customers shows sent quotes or its empty state, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    // Operations reads quotes and has no setup list, which the owner of alpha sees first.
    await signIn(page, "Operations", "/t/alpha");
    const quotes = page.getByRole("region", { name: "Quotes with customers" });
    await quotes.scrollIntoViewIfNeeded();
    const rows = quotes.getByRole("listitem");
    await expect(rows.first().or(quotes.getByText("No quotes are waiting"))).toBeVisible();
    for (const row of await rows.all()) await expect(row).toContainText(/(Opened|Not opened)/);
    expect(await scrollsSideways(page)).toBe(false);
    if (width === 390) {
      const box = await quotes.boundingBox();
      expect(Math.round(box!.width)).toBeGreaterThan(width - 64);
    }
  });
}
