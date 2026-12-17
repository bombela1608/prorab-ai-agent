import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// MVP-F7: the calendar with the mock API. The visits of the next weekday, of Alex Adams, Alex Baker and Alex Cruz,
// exist for these tests only (src/mocks/orders.ts); Alex Cruz has time off from 15:00 that day (src/mocks/schedule.ts).

const ZONE = "America/Los_Angeles";
const DAY_MS = 86_400_000;
const dateIn = (instant: number) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(new Date(instant));
const today = () => dateIn(Date.now());

/** The next Monday to Friday after today in the zone of alpha, as src/mocks/orders.ts finds it. */
function nextWeekday(): string {
  const base = Date.parse(`${today()}T12:00:00Z`);
  for (let offset = 1; ; offset++) {
    const weekday = new Date(base + offset * DAY_MS).getUTCDay();
    if (weekday !== 0 && weekday !== 6) return new Date(base + offset * DAY_MS).toISOString().slice(0, 10);
  }
}

const label = (date: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${date}T12:00:00Z`));
const column = (page: Page, name: string) => page.getByRole("group", { name, exact: true });
const panel = (page: Page, customer: string) => page.getByRole("dialog", { name: `Visit of ${customer}` });

test("a day has a column per employee with their visits, time off and a visit of two people in both columns", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=Alex`);
  await expect(page.getByRole("region", { name: `Visits of ${label(day)}` })).toBeVisible();
  await expect(column(page, "Alex Adams").getByRole("button", { name: /09:00–10:30 · Jane Stone · Drain cleaning · Scheduled/ })).toBeVisible();
  await expect(column(page, "Alex Adams").getByRole("button", { name: /Rachel Cole/ })).toBeVisible();
  await expect(column(page, "Alex Cruz").getByRole("button", { name: /13:00–14:00 · Rachel Cole/ })).toBeVisible();
  await expect(column(page, "Alex Cruz").getByText("Time off · other")).toBeVisible();
  await expectNoAxeErrors(page);
});

test("a held visit in the time off of its employee is marked", async ({ page }) => {
  const tomorrow = dateIn(Date.now() + DAY_MS);
  await signIn(page, "Owner", `/t/alpha/calendar?day=${tomorrow}&search=Lee`);
  await expect(column(page, "Lee Chan").getByRole("button", { name: /Rachel Cole · Camera check · Held · In time off/ })).toBeVisible();
  await expect(column(page, "Lee Chan").getByText("Time off · sick")).toBeVisible();
  await column(page, "Lee Chan")
    .getByRole("button", { name: /Rachel Cole/ })
    .click();
  await expect(panel(page, "Rachel Cole").getByText("Lee Chan has time off during this visit.")).toBeVisible();
});

test("the week has a row per employee, and day, view and filter stay in the address", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=Alex`);
  await page.getByRole("navigation", { name: "View" }).getByRole("link", { name: "Week" }).click();
  await expect(page).toHaveURL(new RegExp(`day=${day}.*view=week|view=week.*day=${day}`));
  const row = page.getByRole("row", { name: /Alex Adams/ });
  await expect(row.getByRole("button", { name: /Jane Stone/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("navigation", { name: "View" }).getByRole("link", { name: "Week" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByLabel("Find employees")).toHaveValue("Alex");
  await page.getByRole("link", { name: "Next week" }).click();
  await expect(page.getByRole("row", { name: /Alex Adams/ }).getByRole("button", { name: /Jane Stone/ })).toHaveCount(0);
});

test.describe("in another time zone", () => {
  test.use({ timezoneId: "Europe/Berlin" });
  test("the calendar names the zone of its times", async ({ page }) => {
    await signIn(page, "Owner", "/t/alpha/calendar");
    await expect(page.getByText(`Times are in the time zone of the location: ${ZONE}.`)).toBeVisible();
  });
});

test("a visit moves in its panel, and a refused move keeps it in place with the reason", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=Alex`);
  await column(page, "Alex Adams")
    .getByRole("button", { name: /Jane Stone · Drain cleaning/ })
    .click();
  const visit = panel(page, "Jane Stone");
  await expect(visit.getByRole("link", { name: /Open order SO-\d+/ })).toBeVisible();
  await expect(visit.getByText("Alex Adams", { exact: true })).toBeVisible();
  await visit.getByRole("button", { name: "Move" }).click();
  await visit.getByLabel("Start").fill("11:00");
  await visit.getByRole("button", { name: "Move" }).click();
  await expect(page.getByRole("status").getByText("The visit was moved.")).toBeVisible();
  await expect(visit.getByText(/11:00–12:30/)).toBeVisible();
  await visit.getByRole("button", { name: "Close" }).click();
  await expect(column(page, "Alex Adams").getByRole("button", { name: /11:00–12:30 · Jane Stone/ })).toBeVisible();

  await column(page, "Alex Adams")
    .getByRole("button", { name: /Jane Stone · Drain cleaning/ })
    .click();
  await visit.getByRole("button", { name: "Move" }).click();
  await visit.getByLabel("Start").fill("16:00");
  await visit.getByLabel("Alex Adams").uncheck();
  await visit.getByLabel("Alex Cruz").check();
  await visit.getByRole("button", { name: "Move" }).click();
  await expect(visit.getByText("The employee has time off then.")).toBeVisible();
  await visit.getByRole("button", { name: "Back" }).click();
  await visit.getByRole("button", { name: "Close" }).click();
  await expect(column(page, "Alex Adams").getByRole("button", { name: /11:00–12:30 · Jane Stone/ })).toBeVisible();
  await expect(column(page, "Alex Cruz").getByRole("button", { name: /Jane Stone/ })).toHaveCount(0);
});

test("a visit is given to another employee, and another is cancelled with a reason", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=Alex`);
  await column(page, "Alex Baker")
    .getByRole("button", { name: /Kim Moss · AC repair/ })
    .click();
  const kim = panel(page, "Kim Moss");
  await kim.getByRole("button", { name: "Change employees" }).click();
  await kim.getByLabel("Alex Baker").uncheck();
  await kim.getByLabel("Alex Diaz").check();
  await kim.getByRole("button", { name: "Change employees" }).click();
  await expect(page.getByRole("status").getByText("The employees were changed.")).toBeVisible();
  await expect(kim.getByText("Alex Diaz", { exact: true })).toBeVisible();
  await kim.getByRole("button", { name: "Close" }).click();
  await expect(column(page, "Alex Diaz").getByRole("button", { name: /Kim Moss/ })).toBeVisible();
  await expect(column(page, "Alex Baker").getByRole("button", { name: /Kim Moss/ })).toHaveCount(0);

  await column(page, "Alex Baker")
    .getByRole("button", { name: /Jane Stone · Camera check/ })
    .click();
  const jane = panel(page, "Jane Stone");
  await jane.getByRole("button", { name: "Cancel visit" }).click();
  await jane.getByRole("button", { name: "Cancel visit" }).click();
  await expect(jane.getByText("Fill this in.")).toBeVisible();
  await jane.getByLabel("Reason").fill("The customer called to cancel.");
  await jane.getByRole("button", { name: "Cancel visit" }).click();
  await expect(page.getByRole("status").getByText("The visit was cancelled.")).toBeVisible();
  await jane.getByRole("button", { name: "Close" }).click();
  await expect(column(page, "Alex Baker").getByRole("button", { name: /Jane Stone/ })).toHaveCount(0);
});

test("the office reports the steps of a visit for an employee, now or within the last 24 hours", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/calendar?search=Lee");
  await column(page, "Lee Chan")
    .getByRole("button", { name: /Jane Stone · Camera check · Arrived/ })
    .click();
  const visit = panel(page, "Jane Stone");
  await expect(visit.getByRole("heading", { name: "Report for Lee Chan" })).toBeVisible();
  await expect(visit.getByRole("button", { name: "On my way" })).toHaveCount(0);
  await visit.getByRole("button", { name: "Start" }).click();
  await visit.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("status").getByText("Saved: Start.")).toBeVisible();
  await expect(visit.getByText("In progress")).toBeVisible();

  await visit.getByRole("button", { name: "Finish" }).click();
  await visit.getByLabel("When did it happen?").selectOption("earlier");
  const old = new Date(Date.now() - 3 * DAY_MS);
  await visit.getByLabel("Date and time").fill(`${dateIn(old.getTime())}T09:00`);
  await visit.getByRole("button", { name: "Finish" }).click();
  await expect(visit.getByText("Choose a time in the last 24 hours.")).toBeVisible();
  await visit.getByLabel("When did it happen?").selectOption("now");
  await visit.getByLabel("Note").fill("Camera shows a clean pipe.");
  await visit.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("status").getByText("Saved: Finish.")).toBeVisible();
  await expect(visit.getByText("Done", { exact: true })).toBeVisible();
});

test("clicking a free time opens a new order for this time and employee", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=Alex Diaz`);
  const free = column(page, "Alex Diaz");
  const box = (await free.boundingBox())!;
  // The grid starts at 08:00 and an hour is 4rem, 64 px: 16:00 is 8 hours down.
  await free.click({ position: { x: box.width / 2, y: 8 * 64 + 4 } });
  await page.waitForURL(/\/orders\/new\?/);
  const url = new URL(page.url());
  const at = url.searchParams.get("at")!;
  expect(new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" }).format(new Date(at))).toBe("16:00");
  expect(dateIn(Date.parse(at))).toBe(day);
  expect(url.searchParams.get("employee")).toMatch(/^[0-9a-f-]{36}$/);
});

test("people who only read the calendar see no changes in the panel", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "HR", `/t/alpha/calendar?day=${day}&search=Alex`);
  await column(page, "Alex Cruz")
    .getByRole("button", { name: /Rachel Cole/ })
    .click();
  const visit = panel(page, "Rachel Cole");
  await expect(visit.getByText("Alex Adams, Alex Cruz")).toBeVisible();
  await expect(visit.getByRole("button", { name: "Move" })).toHaveCount(0);
  await expect(visit.getByRole("button", { name: "Cancel visit" })).toHaveCount(0);
  await expect(visit.getByRole("link", { name: /Open order/ })).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the calendar is a list per day, and a visit opens its panel", async ({ page }) => {
    const day = nextWeekday();
    await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=Alex Adams`);
    await page.getByRole("button", { name: /13:00–14:00 · Rachel Cole/ }).click();
    await expect(panel(page, "Rachel Cole").getByRole("button", { name: "Move" })).toBeVisible();
  });
});
