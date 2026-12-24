import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { expectNoAxeErrors } from "./helpers";
import { REAL_URL } from "./ports";

// PILOT-F7 D12 (#496): the first screen with the real server, on the production build with its strict
// Content-Security-Policy. The companies come from e2e/setup/dashboard-company.ts: "full" with an order, a visit today and
// a late task; "fresh" with nothing. Nothing goes to production unless these pass (@release-gate).

const REAL = REAL_URL;
/** The name of the session cookie, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const SESSION_COOKIE = "__Host-session";
/** Where the cookie belongs. Its prefix __Host- needs Secure and Path=/; Chromium refuses it with `url` on http. */
const HOST_COOKIE = { domain: new URL(REAL).hostname, path: "/", secure: true };
const WIDTHS = { wide: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } } as const;
/** The least size of a touch target on the phone, as docs/ui asks. */
const TOUCH_PX = 44;
const CARDS = ["Revenue", "Active orders", "New leads", "Unpaid"];
/**
 * The most the page may move while its blocks load (PILOT-F7.D21): the cumulative layout shift that browsers count as
 * "good". Each block shows a skeleton of its own height until its list arrives, so the page should not move at all.
 */
const LAYOUT_SHIFT_MAX = 0.1;

type Setup = {
  full: { slug: string; owner: string; operations: string; specialist: string; crew: string; customer: string; order: string; task: string };
  fresh: { slug: string; owner: string };
  starter: { slug: string; owner: string };
};

let setup: Setup;

test.beforeAll(() => {
  const output = execFileSync("npx", ["tsx", "e2e/setup/dashboard-company.ts"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  setup = JSON.parse(output.trim().split("\n").at(-1)!) as Setup;
});

async function open(browser: Browser, cookie: string, viewport: { width: number; height: number }): Promise<Page> {
  const context = await browser.newContext({ baseURL: REAL, viewport });
  await context.addCookies([{ name: SESSION_COOKIE, value: cookie, ...HOST_COOKIE }]);
  // Counts the layout shifts of each page from its first paint, as the browser reports them (PILOT-F7.D21).
  await context.addInitScript(() => {
    const shifts: number[] = [];
    Object.assign(window, { layoutShifts: shifts });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!entry.hadRecentInput) shifts.push(entry.value);
    }).observe({ type: "layout-shift", buffered: true });
  });
  const page = await context.newPage();
  const refused: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /Content Security Policy|Content-Security-Policy/i.test(message.text())) refused.push(message.text());
  });
  refusedOf.set(page, refused);
  return page;
}

/** What the strict CSP refused on each page. */
const refusedOf = new WeakMap<Page, string[]>();

/** Checks that no script was refused, then closes the page. */
async function close(page: Page) {
  expect(refusedOf.get(page), "scripts refused by the CSP").toEqual([]);
  await page.context().close();
}

const block = (page: Page, name: string) => page.getByRole("region", { name });

/** How far the page moved while its blocks loaded: waits until no block is loading, then sums the shifts. */
async function layoutShift(page: Page): Promise<number> {
  await page.waitForFunction(() => document.querySelectorAll("section[aria-busy]").length === 0);
  return page.evaluate(() => (window as unknown as { layoutShifts: number[] }).layoutShifts.reduce((sum, value) => sum + value, 0));
}

/** The page scrolls sideways, which content must not do. */
const scrollsSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

/** Links, buttons and checkboxes of the blocks that are smaller than a finger, as "name: height". */
async function smallTargets(page: Page): Promise<string[]> {
  return page.locator("main").evaluate((main, least) => {
    const targets = Array.from(main.querySelectorAll<HTMLElement>("section a, section button, section label:has(input[type=checkbox])"));
    return targets
      .filter((target) => target.offsetParent !== null && !target.closest("p, td") && target.getBoundingClientRect().height < least)
      .map((target) => `${target.textContent?.trim() || target.getAttribute("aria-label")}: ${Math.round(target.getBoundingClientRect().height)}`);
  }, TOUCH_PX);
}

for (const [width, viewport] of Object.entries(WIDTHS)) {
  test(`@release-gate at ${width} the owner of a company with data sees the four cards and the blocks with their data`, async ({ browser }) => {
    const page = await open(browser, setup.full.owner, viewport);
    await page.goto(`/t/${setup.full.slug}`);
    await expect(page.getByRole("heading", { level: 1, name: /^Today, / })).toBeVisible();
    // PILOT-F7.D21: the page does not move while its blocks load.
    expect(await layoutShift(page)).toBeLessThan(LAYOUT_SHIFT_MAX);
    const numbers = block(page, "This month");
    for (const card of CARDS) await expect(numbers.getByRole("link", { name: new RegExp(`^${card}`) })).toBeVisible();
    await expect(numbers.getByRole("link", { name: /^Active orders/ })).toContainText("1");
    // The table on a wide screen, the cards on a phone: the one that shows.
    await expect(block(page, "Today's visits").getByText(setup.full.customer).filter({ visible: true }).first()).toBeVisible();
    // PILOT-F7.D14: By crew at 1280 px and the list on a phone; the visit is in the lane of its employee either way.
    const today = block(page, "Today's visits");
    await expect(today.getByRole("button", { name: width === "wide" ? "By crew" : "List" })).toHaveAttribute("aria-pressed", "true");
    if (width === "phone") await today.getByRole("button", { name: "By crew" }).click();
    await expect(today.getByRole("list", { name: "Visits by crew" }).getByRole("link", { name: new RegExp(setup.full.customer) }).filter({ visible: true })).toBeVisible();
    const tasks = block(page, "My tasks");
    await expect(tasks.getByRole("listitem").first()).toContainText(setup.full.task);
    await expect(tasks.getByRole("listitem").first()).toContainText("Late");
    await expect(tasks.getByText("1 late")).toBeVisible();
    await expect(block(page, "Needs attention")).toBeVisible();
    await expect(block(page, "Waiting for you").getByText("No one is waiting.")).toBeVisible();
    // PILOT-F7.D18: the late task of the owner waits in Follow up too.
    await expect(block(page, "Follow up").getByText(setup.full.task)).toBeVisible();
    await expect(block(page, "Follow up").getByText("1 to follow up")).toBeVisible();
    // PILOT-F7.D24: the confirmed order in the block Orders.
    await expect(block(page, "Orders").getByRole("link", { name: /^Confirmed 1 order\s*· 100%$/ })).toBeVisible();
    // PILOT-F7.D21: the second wave with the data of this company, which has no quotes, leads or invoices yet.
    await expect(block(page, "Quotes with customers").getByText("No quotes are waiting")).toBeVisible();
    await expect(block(page, "Last 30 days").getByText("No leads in the last 30 days")).toBeVisible();
    await expect(block(page, "Cash this week").getByText("Nothing is due this week")).toBeVisible();
    // PILOT-F7.D22: the specialist of the visit in Team today, with the visit and a status word.
    const crew = block(page, "Team today").getByRole("link", { name: new RegExp(setup.full.crew) });
    await expect(crew).toContainText("1 visit today");
    await expect(crew).toContainText(/Working|Away until|Off today/);
    // PILOT-F7.D20: the assistant is on; the owner sees what AI cost today against the daily limit.
    const assistant = block(page, "Assistant");
    await expect(assistant.getByText("Answered by AI")).toBeVisible();
    await expect(assistant.getByRole("meter", { name: "AI cost today" })).toHaveAttribute("aria-valuetext", "$0.25 of $1.00, 25% of the daily limit");
    // PILOT-F7.D23: the customer made this month counts as new; nobody has paid yet.
    await expect(page.getByRole("region", { name: "Customers", exact: true }).getByText("New this month")).toBeVisible();
    await expect(page.getByRole("region", { name: "Customers", exact: true }).getByText("No payments in the last 90 days")).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);
    if (width === "phone") expect(await smallTargets(page)).toEqual([]);
    await expectNoAxeErrors(page);
    // PILOT-F7.D26 (#552): on the production build with its strict CSP the blocks are live, and Refresh loads them again.
    const live = page.getByRole("group", { name: "Updates of the start page" });
    await expect(live.getByRole("status")).toHaveText(/^Updated \d{2}:\d{2}$/);
    await live.getByRole("button", { name: "Refresh" }).click();
    await expect(live.getByRole("button", { name: "Refresh" })).toBeEnabled();
    await expect(live.getByRole("status")).toHaveText(/^Updated \d{2}:\d{2}$/);
    // PILOT-F7.D25: a company with one location has no location to choose.
    const choice = page.getByRole("navigation", { name: "Period and location" });
    await expect(choice.getByRole("combobox", { name: "Location" })).toHaveCount(0);
    // A period changes the numbers, and the start page keeps it without the address.
    await choice.getByRole("link", { name: "This quarter" }).click();
    await expect(page.getByRole("region", { name: "This quarter", exact: true }).getByRole("link", { name: /^Active orders/ })).toBeVisible();
    await page.goto(`/t/${setup.full.slug}`);
    await expect(page.getByRole("region", { name: "This quarter", exact: true })).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);
    await close(page);
  });

  test(`@release-gate at ${width} a new company shows the empty state of each block`, async ({ browser }) => {
    const page = await open(browser, setup.fresh.owner, viewport);
    await page.goto(`/t/${setup.fresh.slug}`);
    await expect(page.getByRole("heading", { level: 1, name: /^Today, / })).toBeVisible();
    expect(await layoutShift(page)).toBeLessThan(LAYOUT_SHIFT_MAX);
    for (const card of CARDS) await expect(block(page, "This month").getByRole("link", { name: new RegExp(`^${card}`) })).toBeVisible();
    await expect(block(page, "Needs attention").getByText("Nothing waits for you.")).toBeVisible();
    await expect(block(page, "Today's visits").getByText("No visits today")).toBeVisible();
    await expect(block(page, "My tasks").getByText("Nothing waits for you.")).toBeVisible();
    await expect(block(page, "My tasks").getByRole("link", { name: "Add a task" })).toBeVisible();
    await expect(block(page, "Waiting for you").getByText("No one is waiting.")).toBeVisible();
    // PILOT-F7.D16: no leads in the last 30 days, with the next step.
    await expect(block(page, "Last 30 days").getByText("No leads in the last 30 days")).toBeVisible();
    // PILOT-F7.D17: nothing is due this week, with the next step.
    await expect(block(page, "Cash this week").getByText("Nothing is due this week")).toBeVisible();
    await expect(block(page, "Cash this week").getByRole("link", { name: "Create invoice" })).toBeVisible();
    await expect(block(page, "Quotes with customers").getByText("No quotes are waiting")).toBeVisible();
    await expect(block(page, "Follow up").getByText("No one is waiting for a follow-up")).toBeVisible();
    await expect(block(page, "Orders").getByText("No orders yet")).toBeVisible();
    await expect(block(page, "Orders").getByRole("link", { name: "New order" })).toBeVisible();
    // PILOT-F7.D22: the owner's own row, or the empty state with the invitation.
    await expect(block(page, "Team today").getByRole("link", { name: /visits? today/ }).first().or(block(page, "Team today").getByText("No employees yet"))).toBeVisible();
    // PILOT-F7.D20: the assistant of a new company is off, and the block says so.
    await expect(block(page, "Assistant").getByText("The assistant is off.")).toBeVisible();
    // PILOT-F7.D23: no customers, with the way to import them.
    await expect(page.getByRole("region", { name: "Customers", exact: true }).getByText("No customers yet")).toBeVisible();
    // PILOT-F7.D19: the card Getting started, with the address of the company given at sign-up done.
    const start = block(page, "Getting started");
    await expect(start.getByText("1 of 6 done")).toBeVisible();
    await expect(start.getByRole("listitem").first()).toContainText("Done");
    await expect(start.getByRole("link", { name: "Add a service" })).toHaveAttribute("href", `/t/${setup.fresh.slug}/services`);
    expect(await scrollsSideways(page)).toBe(false);
    if (width === "phone") expect(await smallTargets(page)).toEqual([]);
    await expectNoAxeErrors(page);
    await close(page);
  });
}

test("@release-gate the owner hides the card Getting started, and it stays hidden after a reload", async ({ browser }) => {
  const page = await open(browser, setup.starter.owner, WIDTHS.phone);
  await page.goto(`/t/${setup.starter.slug}`);
  const start = block(page, "Getting started");
  await start.getByRole("button", { name: "Hide" }).click();
  await expect(start).toBeHidden();
  await page.reload();
  await expect(block(page, "This month")).toBeVisible();
  await expect(block(page, "Getting started")).toBeHidden();
  await close(page);
});

test("@release-gate each role sees the blocks it may open", async ({ browser }) => {
  // Operations answers customers and reads the numbers: the same blocks as the owner.
  const operations = await open(browser, setup.full.operations, WIDTHS.wide);
  await operations.goto(`/t/${setup.full.slug}`);
  for (const name of ["This month", "Needs attention", "Today's visits", "My tasks", "Waiting for you", "Assistant"]) await expect(block(operations, name)).toBeVisible();
  // PILOT-F7.D20: the cost of AI is for the owner only. Without it and without conversations the block says so.
  await expect(block(operations, "Assistant").getByText("No conversations in the last 7 days.")).toBeVisible();
  await expect(block(operations, "Assistant").getByRole("meter")).toHaveCount(0);
  // PILOT-F7.D27 (#552): the third wave too, with the choice of period; the card Getting started is for owner and admin.
  for (const name of ["Orders", "Team today"]) await expect(block(operations, name)).toBeVisible();
  await expect(operations.getByRole("region", { name: "Customers", exact: true })).toBeVisible();
  await expect(operations.getByRole("navigation", { name: "Period and location" })).toBeVisible();
  await expect(operations.getByRole("group", { name: "Updates of the start page" })).toBeVisible();
  await expect(block(operations, "Getting started")).toHaveCount(0);
  await close(operations);

  // A specialist starts on their own page of work, which shows their visits of today (owner's decision on the first pages).
  const specialist = await open(browser, setup.full.specialist, WIDTHS.phone);
  await specialist.goto(`/t/${setup.full.slug}`);
  await expect(specialist).toHaveURL(new RegExp(`/t/${setup.full.slug}/work`));
  await expect(specialist.getByText(setup.full.customer).first()).toBeVisible();
  await close(specialist);
});
