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
      // #433: each number opens its list with the same period and location; with no location chosen, only the statuses.
      ["Active orders", /^\/t\/alpha\/orders\?view=all&status=ACTIVE$/],
      ["Revenue", /^\/t\/alpha\/payments\?from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}$/],
      // PILOT-F7.D25: the leads created in the period of the numbers.
      ["New leads", /^\/t\/alpha\/leads\?view=list&from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}&step=created$/],
    ] as const) {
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

    // PILOT-F7.D17: cash this week, a bar per day that opens the open invoices due that day, or the empty state.
    const cash = page.getByRole("region", { name: "Cash this week" });
    await expect(cash.getByRole("link", { name: /^[A-Z][a-z]+day\b.*: \$[\d,.]+$/ }).first().or(cash.getByText("Nothing is due this week"))).toBeVisible();
    const dueDays = cash.getByRole("link", { name: /^[A-Z][a-z]+day\b.*: \$[\d,.]+$/ });
    if ((await dueDays.count()) > 0) {
      await expect(dueDays).toHaveCount(7);
      for (const href of await dueDays.evaluateAll((links) => links.map((link) => link.getAttribute("href")))) expect(href).toMatch(/^\/t\/alpha\/invoices\?due=\d{4}-\d{2}-\d{2}$/);
    }
    expect(await scrollsSideways(page)).toBe(false);

    // PILOT-F7.D16: the last 30 days, leads created, quote sent and won, each a link to its list with its share.
    const funnel = page.getByRole("region", { name: "Last 30 days" });
    const steps = funnel.getByRole("link", { name: /^(Leads created|Quote sent|Won)\s*\d+ leads?\s*· (\d+%|-)$/ });
    await expect(steps).toHaveCount(3);
    for (const href of await steps.evaluateAll((links) => links.map((link) => link.getAttribute("href")))) expect(href).toMatch(/^\/t\/alpha\/leads\?view=list&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}&step=(created|quoted|won)$/);
    // PILOT-F7.D24: orders by status, a row per status in the order of the work with its count and share in words, each
    // opening the list of its status; rows a finger high on the phone.
    const statuses = page.getByRole("region", { name: "Orders" });
    const rowsOfStatuses = statuses.getByRole("link", { name: / \d+ orders?( · Waiting \d+)?\s*· \d+%$/ });
    await expect(rowsOfStatuses).toHaveCount(5);
    await expect(rowsOfStatuses.first()).toHaveAccessibleName(/^Requested /);
    await expect(rowsOfStatuses.last()).toHaveAccessibleName(/^Completed this week /);
    for (const href of await rowsOfStatuses.evaluateAll((links) => links.map((link) => link.getAttribute("href")))) expect(href).toMatch(/^\/t\/alpha\/orders\?view=all&status=[A-Z_]+(&completedFrom=[^&]+&completedTo=[^&]+)?$/);
    if (width === 390) for (const height of await rowsOfStatuses.evaluateAll((links) => links.map((link) => link.getBoundingClientRect().height))) expect(height).toBeGreaterThanOrEqual(44);
    await statuses.getByText("Show as table").click();
    await expect(statuses.getByRole("table", { name: "Orders" }).getByRole("row")).toHaveCount(6);
    expect(await scrollsSideways(page)).toBe(false);

    // PILOT-F7.D22: team today, a row per employee with a status word and the visits of today, each opening the employee.
    const team = page.getByRole("region", { name: "Team today" });
    const people = team.getByRole("link", { name: /visits? today/ });
    expect(await people.count()).toBeGreaterThan(1);
    for (const text of await people.allInnerTexts()) expect(text).toMatch(/Working|Away until|Off today/);
    for (const href of await people.evaluateAll((links) => links.map((link) => link.getAttribute("href")))) expect(href).toMatch(/^\/t\/alpha\/team\/employees\?search=[^&]+&employee=[^&]+$/);
    if (width === 390) for (const height of await people.evaluateAll((links) => links.map((link) => link.getBoundingClientRect().height))) expect(height).toBeGreaterThanOrEqual(44);
    // PILOT-F7.D23: the new customers of this month, and the customers who paid the most, each bar with its sum and
    // opening the customer; rows a finger high on the phone.
    const customers = page.getByRole("region", { name: "Customers", exact: true });
    await expect(customers.getByText("New this month")).toBeVisible();
    const payers = customers.getByRole("link", { name: /\$[\d,.]+/ });
    expect(await payers.count()).toBeGreaterThan(0);
    for (const href of await payers.evaluateAll((links) => links.map((link) => link.getAttribute("href")))) expect(href).toMatch(/^\/t\/alpha\/customers\/[^/?]+$/);
    if (width === 390) for (const height of await payers.evaluateAll((links) => links.map((link) => link.getBoundingClientRect().height))) expect(height).toBeGreaterThanOrEqual(44);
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

// PILOT-F7.D17: a bar of Cash this week opens the open invoices due on its day, with the way back to all open ones.
test("the invoices due on one day are the open invoices of that day", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/invoices?due=2026-12-16");
  // The heading of the list says it; the caption of its table says the same for screen readers.
  await expect(page.getByText("Open invoices due on December 16, 2026", { exact: true }).and(page.locator("span"))).toBeVisible();
  await expect(page.getByRole("link", { name: /^Open/ })).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "All open invoices" }).click();
  await expect(page).toHaveURL(/\/t\/alpha\/invoices\?view=open$/);
});

// PILOT-F7.D16: a step of the funnel opens the leads list of that step, as many as it says.
test("a step of the last 30 days opens the list of its leads, as many as it says", async ({ page }) => {
  await signIn(page, "Operations", "/t/alpha");
  const step = page.getByRole("region", { name: "Last 30 days" }).getByRole("link", { name: /^Leads created/ });
  const count = Number((await step.innerText()).match(/(\d+) leads?/)![1]);
  await step.click();
  await expect(page).toHaveURL(/\/t\/alpha\/leads\?view=list&from=.*&step=created$/);
  await expect(page.getByText(/^Leads created from .+ to .+$/)).toBeVisible();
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

// PILOT-F7.D24: the count of a status equals the orders list it opens, also for completed orders of this week.
for (const status of ["Confirmed", "Completed this week"]) {
  test(`the bar ${status} of the orders opens the list of its orders, as many as it says`, async ({ page }) => {
    await signIn(page, "Operations", "/t/alpha");
    const row = page.getByRole("region", { name: "Orders" }).getByRole("link", { name: new RegExp(`^${status} \\d+ orders?`) });
    const count = Number((await row.innerText()).match(/(\d+) orders?/)![1]);
    await row.click();
    await expect(page).toHaveURL(/\/t\/alpha\/orders\?view=all&status=/);
    // A list with a filter that finds nothing says so in the words of a search.
    if (count === 0) await expect(page.getByText("No orders match the search.")).toBeVisible();
    else await expect(page.getByRole("table").getByRole("row")).toHaveCount(count + 1);
  });
}
