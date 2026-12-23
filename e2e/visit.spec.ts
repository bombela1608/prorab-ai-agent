import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { REAL_URL } from "./ports";

// MVP-I3: a visit, from the office and on the phone, with the real server and its live updates. The company comes from
// e2e/setup/visit-company.ts: an office owner, one specialist per scenario, and visits made through the real commands.

const REAL = REAL_URL;
/** The name of the session cookie, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const SESSION_COOKIE = "__Host-session";
/** Where the cookie belongs. Its prefix __Host- needs Secure and Path=/; Chromium refuses it with `url` on http. */
const HOST_COOKIE = { domain: new URL(REAL).hostname, path: "/", secure: true };
/** How soon a step on the phone must show in the calendar. */
const LIVE_MS = 2_000;
const PHONE = { width: 360, height: 740 };
const DAY_MS = 86_400_000;

type Person = { cookie: string; employeeId: string; membershipId: string; name: string };
type Visit = { id: string; orderId: string; orderNumber: string; startsAt: string };
type Setup = {
  slug: string;
  zone: string;
  office: string;
  customer: string;
  service: string;
  people: Record<"phone" | "office" | "moves" | "leaver" | "taker" | "planned", Person>;
  visits: Record<"phone" | "offline" | "absent" | "reported" | "move" | "cancel" | "handedOver" | "stays" | "takerBusy", Visit>;
};

let setup: Setup;

test.beforeAll(() => {
  const output = execFileSync("npx", ["tsx", "e2e/setup/visit-company.ts"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  setup = JSON.parse(output.trim().split("\n").at(-1)!) as Setup;
});

async function open(browser: Browser, cookie: string, phone = false): Promise<Page> {
  const context = await browser.newContext({ baseURL: REAL, ...(phone ? { viewport: PHONE } : {}) });
  await context.addCookies([{ name: SESSION_COOKIE, value: cookie, ...HOST_COOKIE }]);
  return context.newPage();
}

const dateIn = (instant: number) => new Intl.DateTimeFormat("en-CA", { timeZone: setup.zone }).format(new Date(instant));
const calendar = (person: Person, instant: string) => `/t/${setup.slug}/calendar?day=${dateIn(Date.parse(instant))}&search=${encodeURIComponent(person.name)}`;
const column = (page: Page, person: Person) => page.getByRole("group", { name: person.name, exact: true });
const card = (page: Page, person: Person) => column(page, person).getByRole("button", { name: new RegExp(setup.customer) });
const panel = (page: Page) => page.getByRole("dialog", { name: `Visit of ${setup.customer}` });

/** Waits until a page listens to live updates (src/ui/data/live.ts). */
const listening = (page: Page) => page.locator("html[data-live]").waitFor({ state: "attached" });

// A release gate, after the broken release of 2026-12-20: the owner's start page, on the production build with its strict
// Content-Security-Policy, shows today's visits with their data, its actions, and runs its scripts.
test("the start page shows the owner today's visits and its actions, with no refused script @release-gate", async ({ browser }) => {
  const page = await open(browser, setup.office);
  const refused: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /Content Security Policy|Content-Security-Policy/i.test(message.text())) refused.push(message.text());
  });
  // The shell asks for its counts from the browser, so an answer to one of them shows that the scripts ran.
  const fromBrowser = page.waitForResponse((response) => response.url().endsWith(`/t/${setup.slug}/graphql`) && response.ok());
  await page.goto(`/t/${setup.slug}`);
  await expect(page.getByRole("heading", { level: 1, name: /^Today, / })).toBeVisible();
  // PILOT-F7.D2: the numbers of this month as cards with their trend and line.
  await expect(page.getByRole("region", { name: "This month" }).getByRole("link", { name: /^Active orders/ })).toBeVisible();
  // PILOT-F7.D3: revenue by week, as bars or as its first step.
  const revenue = page.getByRole("region", { name: "Revenue by week" });
  await expect(revenue.getByRole("group", { name: "Revenue by week" }).or(revenue.getByText("No payments yet. Record or collect the first payment."))).toBeVisible();
  // PILOT-F7.D6: leads by stage, as rows or as its first step.
  const stages = page.getByRole("region", { name: "Leads by stage" });
  await expect(stages.getByRole("link", { name: /\d+%$/ }).first().or(stages.getByText("No leads yet"))).toBeVisible();
  // PILOT-F7.D5: the visits of this week, today among them.
  await expect(page.getByRole("region", { name: "Visits this week" }).getByRole("link", { name: /, Today: [1-9]\d* visits?$/ })).toBeVisible();
  // PILOT-F7.D14: at this width By crew shows first, with each employee's visits in their lane; List shows the table.
  const today = page.getByRole("region", { name: "Today's visits" });
  await expect(today.getByRole("list", { name: setup.people.phone.name }).filter({ visible: true }).getByRole("link", { name: new RegExp(setup.customer) }).first()).toBeVisible();
  await today.getByRole("button", { name: "List" }).click();
  const visits = page.getByRole("table");
  await expect(visits.getByRole("row").filter({ hasText: setup.people.phone.name }).first()).toContainText(setup.customer);
  await expect(visits.getByRole("row").filter({ hasText: setup.people.office.name }).first()).toContainText(setup.service);
  await expect(page.getByText("No visits today")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "New order" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open calendar" })).toBeVisible();
  // PILOT-F7: the blocks of the dashboard. "Needs attention" shows its entries or its empty state, never its error.
  await expect(page.getByRole("heading", { level: 2, name: "Today's visits" })).toBeVisible();
  const attention = page.getByRole("region", { name: "Needs attention" });
  await expect(attention).toBeVisible();
  await expect(attention.getByRole("listitem").first().or(attention.getByText("Nothing waits for you."))).toBeVisible();
  // PILOT-F7 D4: "My tasks" shows the person's open tasks or its empty state.
  const tasks = page.getByRole("region", { name: "My tasks" });
  await expect(tasks.getByRole("listitem").first().or(tasks.getByText("Nothing waits for you."))).toBeVisible();
  // PILOT-F7 D7: "Waiting for you" shows the conversations that wait for a person or its empty state.
  const waiting = page.getByRole("region", { name: "Waiting for you" });
  await expect(waiting.getByRole("listitem").first().or(waiting.getByText("No one is waiting."))).toBeVisible();
  // PILOT-F7.D8: the block Unpaid shows its invoices or its empty state.
  await expect(page.getByRole("region", { name: "Unpaid invoices" }).getByRole("listitem").first().or(page.getByText("Nothing unpaid."))).toBeVisible();
  // PILOT-F7.D16: the last 30 days, its steps or its empty state.
  const funnel = page.getByRole("region", { name: "Last 30 days" });
  await expect(funnel.getByRole("link", { name: /^Leads created/ }).or(funnel.getByText("No leads in the last 30 days"))).toBeVisible();
  // PILOT-F7.D17: cash this week, its bars or its empty state.
  const cash = page.getByRole("region", { name: "Cash this week" });
  await expect(cash.getByRole("link", { name: /^[A-Z][a-z]+day\b.*: \$[\d,.]+$/ }).first().or(cash.getByText("Nothing is due this week"))).toBeVisible();
  // PILOT-F7.D9: the block Recent payments shows its payments or its empty state.
  const recentPayments = page.getByRole("region", { name: "Recent payments" });
  await expect(recentPayments.getByRole("listitem").first().or(recentPayments.getByText("No payments yet", { exact: true }))).toBeVisible();
  // PILOT-F7.D10: the block Activity shows its changes or its empty state.
  await expect(page.getByRole("region", { name: "Activity" }).getByRole("listitem").first().or(page.getByText("Nothing has happened yet. Create a lead or an order."))).toBeVisible();
  // PILOT-F7 D11: "To approve" shows the quotes that wait, or nothing at all when none waits; never its error.
  const approvals = page.getByRole("region", { name: "To approve" });
  await expect(page.getByText("To approve could not be loaded.")).toHaveCount(0);
  expect((await approvals.count()) === 0 || (await approvals.getByRole("listitem").count()) > 0).toBe(true);
  // PILOT-F7.D15: the block Quotes with customers shows its sent quotes or its empty state.
  const waitingQuotes = page.getByRole("region", { name: "Quotes with customers" });
  await expect(waitingQuotes.getByRole("listitem").first().or(waitingQuotes.getByText("No quotes are waiting"))).toBeVisible();
  await fromBrowser;
  expect(refused).toEqual([]);
  await page.context().close();
});

test("the office plans a visit that appears on the phone, and a time chosen twice is taken for the second", async ({ browser }) => {
  test.setTimeout(120_000);
  const phone = await open(browser, setup.people.planned.cookie, true);
  await phone.goto(`/t/${setup.slug}/work`);
  await listening(phone);
  await expect(phone.getByText(setup.customer)).toHaveCount(0);

  const first = await open(browser, setup.office);
  const second = await open(browser, setup.office);
  for (const page of [first, second]) {
    await page.goto(`/t/${setup.slug}/orders/new`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("combobox", { name: "Customer" }).fill(setup.customer);
    // The customer itself, not the offer to make a new one with this name.
    await page
      .getByRole("option", { name: new RegExp(`^${setup.customer}`) })
      .first()
      .click();
    await page.getByLabel("Service 1", { exact: true }).selectOption({ label: setup.service });
    await page.getByLabel("Employee").selectOption({ label: setup.people.planned.name });
    await expect(page.getByRole("group", { name: "Free times" }).getByRole("button").first()).toBeVisible();
  }
  // Both offices see the same list; each chooses its first time.
  await first.getByRole("group", { name: "Free times" }).getByRole("button").first().click();
  await expect(first.getByText(/Held for you: /)).toBeVisible();
  // The second office chose from the same list: the time is taken now, and it gets the nearest free times.
  await second.getByRole("group", { name: "Free times" }).getByRole("button").first().click();
  await expect(second.getByText("This time was just taken. Here are the nearest free times.")).toBeVisible();

  await first.getByRole("button", { name: "Create and confirm" }).click();
  await expect(first.getByRole("status").getByText(/Order SO-\d+ is confirmed\./)).toBeVisible();
  await expect(phone.getByRole("link", { name: new RegExp(`${setup.service}.*${setup.customer}`) })).toBeVisible();
});

test("each step on the phone shows in the calendar within 2 seconds", async ({ browser }) => {
  test.setTimeout(120_000);
  const office = await open(browser, setup.office);
  await office.goto(calendar(setup.people.phone, setup.visits.phone.startsAt));
  await listening(office);
  const phone = await open(browser, setup.people.phone.cookie, true);
  await phone.goto(`/t/${setup.slug}/work/${setup.visits.phone.id}`);
  await listening(phone);
  for (const [step, status] of [
    ["On my way", "On the way"],
    ["Arrived", "Arrived"],
    ["Start", "In progress"],
  ] as const) {
    await phone.getByRole("button", { name: step, exact: true }).click();
    await expect(card(office, setup.people.phone).filter({ hasText: status }).first()).toBeVisible({ timeout: LIVE_MS });
  }
  await phone.getByRole("button", { name: "Finish", exact: true }).click();
  await phone.getByRole("dialog", { name: "Finish the visit" }).getByRole("button", { name: "Finish" }).click();
  await expect(card(office, setup.people.phone).filter({ hasText: "Done" }).first()).toBeVisible({ timeout: LIVE_MS });
});

test("steps made without a connection reach the calendar when the phone is back", async ({ browser }) => {
  test.setTimeout(120_000);
  const office = await open(browser, setup.office);
  await office.goto(calendar(setup.people.phone, setup.visits.offline.startsAt));
  await listening(office);
  const phone = await open(browser, setup.people.phone.cookie, true);
  await phone.goto(`/t/${setup.slug}/work/${setup.visits.offline.id}`);
  await listening(phone);
  await phone.context().setOffline(true);
  await phone.getByRole("button", { name: "On my way", exact: true }).click();
  await phone.getByRole("button", { name: "Arrived", exact: true }).click();
  await expect(phone.getByText("2 steps will be sent later.")).toBeVisible();
  await phone.context().setOffline(false);
  await expect(phone.getByText(/steps? will be sent later/)).toHaveCount(0);
  await expect(card(office, setup.people.phone).filter({ hasText: "Arrived" }).last()).toBeVisible({ timeout: 10_000 });
});

test("the office reports steps: a customer who is absent, and a visit that needs a return visit", async ({ browser }) => {
  test.setTimeout(120_000);
  const office = await open(browser, setup.office);
  await office.goto(calendar(setup.people.office, setup.visits.absent.startsAt));
  await card(office, setup.people.office).filter({ hasText: "Scheduled" }).first().click();
  const absent = panel(office);
  await expect(absent.getByRole("heading", { name: `Report for ${setup.people.office.name}` })).toBeVisible();
  await absent.getByRole("button", { name: "Customer absent" }).click();
  await absent.getByLabel("Reason").fill("Nobody at the door.");
  await absent.getByRole("button", { name: "Customer absent" }).click();
  await expect(office.getByRole("status").getByText("Saved: Customer absent.")).toBeVisible();
  await expect(absent.getByText("No show", { exact: true })).toBeVisible();
  await absent.getByRole("button", { name: "Close" }).click();

  await card(office, setup.people.office).filter({ hasText: "Scheduled" }).first().click();
  const reported = panel(office);
  await reported.getByRole("button", { name: "Start" }).click();
  await reported.getByRole("button", { name: "Start" }).click();
  await expect(office.getByRole("status").getByText("Saved: Start.")).toBeVisible();
  await reported.getByRole("button", { name: "Must come again" }).click();
  await reported.getByLabel("Reason").fill("A part is missing.");
  await reported.getByRole("button", { name: "Must come again" }).click();
  await expect(office.getByRole("status").getByText("Saved: Must come again.")).toBeVisible();
  await expect(reported.getByText("Not finished", { exact: true })).toBeVisible();

  // The return visit, from the order.
  await office.goto(`/t/${setup.slug}/orders/${setup.visits.reported.orderId}`);
  await office.getByRole("button", { name: "Plan return visit" }).click();
  const drawer = office.getByRole("dialog", { name: `Plan return visit for order ${setup.visits.reported.orderNumber}` });
  await drawer.getByRole("group", { name: "Free times" }).getByRole("button").first().click();
  await drawer.getByRole("button", { name: "Plan visit" }).click();
  await expect(office.locator("main").getByText("Scheduled").first()).toBeVisible();
});

test("time off over a visit names it; a move into it is refused; others see a move at once, and after a lost connection", async ({ browser }) => {
  test.setTimeout(120_000);
  const person = setup.people.moves;
  const watcher = await open(browser, setup.office);
  await watcher.goto(calendar(person, setup.visits.move.startsAt));
  await listening(watcher);
  await expect(card(watcher, person).filter({ hasText: /10:00–10:30/ })).toBeVisible();

  // Time off over the visit: the page names the visit inside it, and a move into the time off is refused.
  const office = await open(browser, setup.office);
  const day = dateIn(Date.parse(setup.visits.move.startsAt));
  await office.goto(`/t/${setup.slug}/team/time-off`);
  await office.getByRole("button", { name: "Add time off" }).first().click();
  const timeOff = office.getByRole("dialog");
  await timeOff.getByLabel("Employee").selectOption({ label: person.name });
  await timeOff.getByLabel("From", { exact: true }).fill(day);
  await timeOff.getByLabel("To", { exact: true }).fill(day);
  await timeOff.getByLabel("Whole days").uncheck();
  await timeOff.getByLabel("From time").fill("09:00");
  await timeOff.getByLabel("To time").fill("11:00");
  await timeOff.getByRole("button", { name: "Save" }).click();
  await expect(office.getByText(new RegExp(`^${person.name} has a visit in this time: .*10:00`))).toBeVisible();

  await office.goto(calendar(person, setup.visits.move.startsAt));
  const move = async (start: string) => {
    await card(office, person).first().click();
    const visit = panel(office);
    await visit.getByRole("button", { name: "Move" }).click();
    await visit.getByLabel("Start").fill(start);
    await visit.getByRole("button", { name: "Move" }).click();
    return visit;
  };
  const refused = await move("10:30");
  await expect(refused.getByText(/time off/i).first()).toBeVisible();
  await refused.getByLabel("Start").fill("12:00");
  await refused.getByRole("button", { name: "Move" }).click();
  await expect(office.getByRole("status").getByText("The visit was moved.").last()).toBeVisible();
  await refused.getByRole("button", { name: "Close" }).click();
  await expect(card(watcher, person).filter({ hasText: /12:00–12:30/ })).toBeVisible({ timeout: LIVE_MS * 2 });

  // After a lost connection the other calendar loads what it missed.
  await watcher.context().setOffline(true);
  const again = await move("14:00");
  await expect(office.getByRole("status").getByText("The visit was moved.").last()).toBeVisible();
  await again.getByRole("button", { name: "Close" }).click();
  await watcher.context().setOffline(false);
  await expect(card(watcher, person).filter({ hasText: /14:00–14:30/ })).toBeVisible({ timeout: 15_000 });
});

test("removing a member gives the visit the other one is free for, and the dialog names the one that stays", async ({ browser }) => {
  test.setTimeout(120_000);
  const office = await open(browser, setup.office);
  await office.goto(`/t/${setup.slug}/team/members`);
  await office
    .getByRole("row", { name: new RegExp(setup.people.leaver.name) })
    .getByRole("button", { name: "Remove" })
    .click();
  const dialog = office.getByRole("dialog", { name: `Remove ${setup.people.leaver.name}` });
  await dialog.getByLabel("Who takes over").selectOption({ label: setup.people.taker.name });
  await expect(dialog.getByText("Yes", { exact: true })).toBeVisible();
  await expect(dialog.getByText(`No, ${setup.people.taker.name} is busy`)).toBeVisible();
  await dialog.getByRole("button", { name: `Remove ${setup.people.leaver.name}` }).click();
  await expect(office.getByRole("status").getByText(`${setup.people.leaver.name} is removed.`)).toBeVisible();

  await office.goto(`/t/${setup.slug}/calendar?day=${dateIn(Date.parse(setup.visits.handedOver.startsAt))}`);
  await expect(card(office, setup.people.taker).filter({ hasText: /10:00–10:30/ })).toBeVisible();
  await expect(card(office, setup.people.leaver).filter({ hasText: /13:00–13:30/ })).toBeVisible();
});

test("a visit is cancelled with a reason and leaves the calendar and the phone", async ({ browser }) => {
  test.setTimeout(120_000);
  const person = setup.people.moves;
  const phone = await open(browser, person.cookie, true);
  await phone.goto(`/t/${setup.slug}/work`);
  await listening(phone);
  const startsAt = setup.visits.cancel.startsAt;
  const shown = Date.parse(startsAt) - Date.now() < 7 * DAY_MS;
  const office = await open(browser, setup.office);
  await office.goto(calendar(person, startsAt));
  await card(office, person)
    .filter({ hasText: /10:00–10:30/ })
    .click();
  const visit = panel(office);
  await visit.getByRole("button", { name: "Cancel visit" }).click();
  await visit.getByLabel("Reason").fill("The customer called to cancel.");
  await visit.getByRole("button", { name: "Cancel visit" }).click();
  await expect(office.getByRole("status").getByText("The visit was cancelled.")).toBeVisible();
  await visit.getByRole("button", { name: "Close" }).click();
  await expect(card(office, person).filter({ hasText: /10:00–10:30/ })).toHaveCount(0);
  if (shown) await expect(phone.getByRole("region", { name: "Done" }).getByText(/Cancelled/)).toBeVisible({ timeout: LIVE_MS * 2 });
});
