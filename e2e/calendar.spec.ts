import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";
import { idleFrames, measureWithinBudgets, percentile95, report, waitForSmoothRunner } from "./speed";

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

/** The instant of a time of a day in the zone of alpha. */
function zoned(date: string, time: string): string {
  const guess = Date.parse(`${date}T${time}:00Z`);
  const shown = Date.parse(`${new Date(guess).toLocaleString("sv-SE", { timeZone: ZONE }).replace(" ", "T")}Z`);
  return new Date(guess - (shown - guess)).toISOString();
}

/**
 * Puts the drain cleaning of Jane Stone with Alex Adams back at 09:00–10:30 of the day, wherever an earlier try of a
 * test moved it, as the mock keeps its records while the server runs (#246).
 */
async function putDrainVisitBack(page: Page, day: string) {
  const errors = await page.evaluate(
    async ({ from, to, startsAt, endsAt }) => {
      const send = async (query: string, variables: Record<string, unknown>) =>
        (
          await fetch("/t/alpha/graphql", {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
            body: JSON.stringify({ query, variables }),
          })
        ).json();
      const employees = await send('query { employees(search: "Alex Adams") { nodes { id fullName } } }', {});
      const adams = employees.data.employees.nodes.find((employee: { fullName: string }) => employee.fullName === "Alex Adams").id;
      const found = await send(
        "query($period: DateTimeRange!, $ids: [ID!]) { appointments(period: $period, employeeIds: $ids, first: 50) { nodes { id version order { customer { displayName } lines { catalogItem { name } } } } } }",
        { period: { from, to }, ids: [adams] },
      );
      type Visit = { id: string; version: number; order: { customer: { displayName: string }; lines: { catalogItem: { name: string } | null }[] } | null };
      const visit = (found.data.appointments.nodes as Visit[]).find(
        (entry) => entry.order?.customer.displayName === "Jane Stone" && entry.order.lines.some((line) => line.catalogItem?.name === "Drain cleaning"),
      )!;
      const moved = await send(
        "mutation($id: ID!, $startsAt: DateTime!, $endsAt: DateTime!, $ids: [ID!], $version: Int) { appointmentReschedule(id: $id, startsAt: $startsAt, endsAt: $endsAt, employeeIds: $ids, notify: false, version: $version) { errors { code reason } } }",
        { id: visit.id, startsAt, endsAt, ids: [adams], version: visit.version },
      );
      return moved.data.appointmentReschedule.errors;
    },
    { from: zoned(day, "00:00"), to: zoned(dateIn(Date.parse(`${day}T12:00:00Z`) + 2 * DAY_MS), "00:00"), startsAt: zoned(day, "09:00"), endsAt: zoned(day, "10:30") },
  );
  expect(errors).toEqual([]);
}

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

// #275: at 1280 px and wider the seven days share the card; narrower, the card scrolls and a fade says so.
for (const [width, fits] of [[1920, true], [1440, true], [1280, true], [800, false]] as const) {
  test(`the week at ${width} px ${fits ? "fits its card" : "scrolls, with a fade at the edge"}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "Owner", `/t/alpha/calendar?day=${nextWeekday()}&view=week`);
    const table = page.getByRole("table").filter({ has: page.getByRole("columnheader", { name: /^Sun/ }) });
    await expect(table).toBeVisible();
    const overflow = await table.evaluate((element) => element.parentElement!.scrollWidth - element.parentElement!.clientWidth);
    if (fits) {
      expect(overflow).toBeLessThanOrEqual(1);
      await expect(page.locator("[data-scroll-hint]")).toHaveCount(0);
    } else {
      expect(overflow).toBeGreaterThan(1);
      await expect(page.locator("[data-scroll-hint]")).toBeVisible();
    }
  });
}

test.describe("in another time zone", () => {
  test.use({ timezoneId: "Europe/Berlin" });
  test("the calendar names the zone of its times", async ({ page }) => {
    await signIn(page, "Owner", "/t/alpha/calendar");
    await expect(page.getByText(`Times are in the time zone of the location: ${ZONE}.`)).toBeVisible();
  });
});

test("a visit moves when only one employee can be chosen, also after that box was unticked and ticked again", async ({ page }) => {
  // A company with one employee, as many small ones: the panel offers one box.
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=${encodeURIComponent("Alex Adams")}`);
  await column(page, "Alex Adams")
    .getByRole("button", { name: /Jane Stone · Drain cleaning/ })
    .click();
  const visit = panel(page, "Jane Stone");
  await visit.getByRole("button", { name: "Move" }).click();
  await expect(visit.getByRole("checkbox")).toHaveCount(1);
  await visit.getByLabel("Alex Adams").uncheck();
  await visit.getByLabel("Alex Adams").check();
  await visit.getByLabel("Start").fill("11:00");
  await visit.getByRole("button", { name: "Move" }).click();
  await expect(page.getByRole("status").getByText("The visit was moved.")).toBeVisible();
});

test("a visit moves in its panel, and a refused move keeps it in place with the reason", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=Alex`);
  await putDrainVisitBack(page, day);
  await page.reload();
  await column(page, "Alex Adams")
    .getByRole("button", { name: /Jane Stone · Drain cleaning/ })
    .click();
  const visit = panel(page, "Jane Stone");
  await expect(visit.getByRole("link", { name: /Open order SO-\d+/ })).toBeVisible();
  await expect(visit.getByText("Alex Adams", { exact: true })).toBeVisible();
  await visit.getByRole("button", { name: "Move" }).click();
  await visit.getByLabel("Start").fill("11:00");
  await visit.getByRole("button", { name: "Move" }).click();
  const moved = page.getByRole("status").getByText("The visit was moved.");
  await expect(moved).toBeVisible();
  // Gone, the toast of this move cannot stand for the one of the move to another day below (#246). It goes by itself:
  // under the open panel its Close button cannot be pressed.
  await expect(moved).toHaveCount(0);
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

  // Moved to another day, the visit leaves this day: no copy of the panel stays behind.
  await column(page, "Alex Adams")
    .getByRole("button", { name: /Jane Stone · Drain cleaning/ })
    .click();
  await visit.getByRole("button", { name: "Move" }).click();
  await visit.getByLabel("Date").fill(dateIn(Date.parse(`${day}T12:00:00Z`) + DAY_MS));
  await visit.getByRole("button", { name: "Move" }).click();
  await expect(page.getByRole("status").getByText("The visit was moved.")).toBeVisible();
  await visit.getByRole("button", { name: "Close" }).click();
  await expect(column(page, "Alex Adams").getByRole("button", { name: /Jane Stone/ })).toHaveCount(0);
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

// #238: the office starting a visit on another day than its planned one sees the planned day on the form first.
test("starting a visit before its day shows its planned day on the form", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=Alex`);
  await column(page, "Alex Cruz").getByRole("button", { name: /13:00–14:00 · Rachel Cole/ }).click();
  const visit = panel(page, "Rachel Cole");
  await visit.getByRole("button", { name: "Start" }).click();
  const planned = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" }).format(new Date(`${day}T12:00:00Z`));
  await expect(visit.getByText(`This visit is planned for ${planned}. Start it now?`)).toBeVisible();
  await visit.getByRole("button", { name: "Back" }).click();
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

// MVP-F7, done when 1: every move with the mouse can also be made with the keyboard. The visits of Blair Adams,
// Blair Baker and Blair Cruz on the next weekday exist for these tests.

/** Drags with the mouse by some pixels, in small steps as a hand does. */
async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let index = 1; index <= 10; index++) await page.mouse.move(from.x + (by.x * index) / 10, from.y + (by.y * index) / 10);
  await page.mouse.up();
}

/** Picks up the focused visit with Space, and waits until the calendar says where it is: it listens for the arrows from then on. */
async function pickUp(page: Page, name: string) {
  await page.keyboard.press("Space");
  await expect(page.locator("[id^=DndLiveRegion]")).toContainText(`${name}: `);
  // dnd-kit starts to listen for the arrows in a timer after the pick-up, and may speak before it runs. A timer set now
  // runs after that one, so the first arrow is not lost when the page is slow (#723).
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)));
}

/** Presses a key while a visit is picked up, and waits until the calendar says where it is now, as a person would. */
async function step(page: Page, key: string, where: string) {
  await page.keyboard.press(key);
  await expect(page.locator("[id^=DndLiveRegion]")).toContainText(where);
}

/** One hour of the day view in pixels: four steps of 1rem. */
const HOUR_PX = 64;

test("a visit is dragged with the mouse to another time and employee, and stays there", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=Blair`);
  const visit = column(page, "Blair Adams").getByRole("button", { name: /Kim Moss · Camera check/ });
  const box = (await visit.boundingBox())!;
  const target = (await column(page, "Blair Baker").boundingBox())!;
  await drag(page, { x: box.x + box.width / 2, y: box.y + 10 }, { x: target.x - box.x, y: HOUR_PX });
  await expect(column(page, "Blair Baker").getByRole("button", { name: /10:00–11:00 · Kim Moss/ })).toBeVisible();
  await expect(column(page, "Blair Adams").getByRole("button", { name: /Kim Moss/ })).toHaveCount(0);
  await page.reload();
  await expect(column(page, "Blair Baker").getByRole("button", { name: /10:00–11:00 · Kim Moss/ })).toBeVisible();
});

test("a drag given up with Escape leaves the visit in place and opens nothing", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=Blair`);
  const visit = column(page, "Blair Baker").getByRole("button", { name: /13:00–14:00 · Rachel Cole/ });
  const box = (await visit.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 10);
  await page.mouse.down();
  for (let index = 1; index <= 5; index++) await page.mouse.move(box.x + box.width / 2 + index * 20, box.y + 10 + index * 20);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page).toHaveURL(/\/calendar\?/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(column(page, "Blair Baker").getByRole("button", { name: /13:00–14:00 · Rachel Cole/ })).toBeVisible();
});

test("a visit is moved with the keyboard to another time and employee", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=Blair`);
  const visit = column(page, "Blair Adams").getByRole("button", { name: /Jane Stone · Drain cleaning/ });
  await expect(visit).toHaveAttribute("aria-roledescription", "draggable");
  await visit.focus();
  await pickUp(page, "Jane Stone");
  await step(page, "ArrowDown", "Jane Stone: 11:15, Blair Adams.");
  await step(page, "ArrowDown", "Jane Stone: 11:30, Blair Adams.");
  await step(page, "ArrowRight", "Jane Stone: 11:30, Blair Baker.");
  await page.keyboard.press("Space");
  await expect(column(page, "Blair Baker").getByRole("button", { name: /11:30–12:30 · Jane Stone/ })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await expect(column(page, "Blair Baker").getByRole("button", { name: /11:30–12:30 · Jane Stone/ })).toBeVisible();
});

// #723: when the visit nears the bottom of the screen, an arrow scrolls the page in place of moving the visit. The visit
// must still be shown, said and dropped at one and the same time, also when the arrows come quickly. Text twice the
// usual size, as a person who reads large text sets it, makes the day taller than the screen.
test("a visit moved with the keyboard while the page scrolls is shown, said and dropped at the same time", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1200 });
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=Blair`);
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  const visit = column(page, "Blair Baker").getByRole("button", { name: /13:00–14:00 · Rachel Cole/ });
  // Where the visit is drawn in its column, which scrolls with the page; and the height of a step of 15 minutes.
  const drawnAt = () =>
    page.evaluate(() => {
      const focused = document.activeElement!;
      return focused.getBoundingClientRect().top - focused.closest("[role=group]")!.getBoundingClientRect().top;
    });
  const stepPx = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).fontSize));
  await visit.focus();
  const before = await drawnAt();
  await pickUp(page, "Rachel Cole");
  for (let index = 0; index < 8; index++) await page.keyboard.press("ArrowDown");
  await expect(page.locator("[id^=DndLiveRegion]")).toContainText("Rachel Cole: 15:00, Blair Baker.");
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await expect.poll(drawnAt).toBe(before + 8 * stepPx);
  // The move is not kept, so the visit stays where the other tests and a repeat of this one find it.
  let startsAt = "";
  await page.route("**/graphql", (route) => {
    const body = route.request().postDataJSON();
    if (body?.operationName !== "VisitReschedule") return route.fallback();
    startsAt = body.variables.startsAt;
    return route.abort();
  });
  await page.keyboard.press("Space");
  await expect(page.locator("[id^=DndLiveRegion]")).toContainText("Rachel Cole dropped at 15:00, Blair Baker.");
  await expect.poll(() => startsAt && new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" }).format(new Date(startsAt))).toBe("15:00");
  await expect(column(page, "Blair Baker").getByRole("button", { name: /13:00–14:00 · Rachel Cole/ })).toBeVisible();
});

test("a refused move goes back, and the reason appears", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=Blair`);
  const visit = column(page, "Blair Baker").getByRole("button", { name: /13:00–14:00 · Rachel Cole/ });
  await visit.focus();
  await pickUp(page, "Rachel Cole");
  // 13:00 plus 5 hours is 18:00, when the location is closed.
  for (let index = 0; index < 20; index++) await page.keyboard.press("ArrowDown");
  await expect(page.locator("[id^=DndLiveRegion]")).toContainText("Rachel Cole: 18:00, Blair Baker.");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").getByText("The visit was not moved: This time is outside the opening hours.")).toBeVisible();
  await expect(column(page, "Blair Baker").getByRole("button", { name: /13:00–14:00 · Rachel Cole/ })).toBeVisible();
});

test("in the week view a visit moves to another employee with the keyboard, and a started visit cannot be dragged", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&view=week&search=Blair`);
  const visit = page.getByRole("row", { name: /Blair Cruz/ }).getByRole("button", { name: /Jane Stone · Camera check/ });
  await visit.focus();
  await pickUp(page, "Jane Stone");
  await step(page, "ArrowUp", "Blair Baker.");
  await page.keyboard.press("Space");
  await expect(page.getByRole("row", { name: /Blair Baker/ }).getByRole("button", { name: /15:00–15:30 · Jane Stone/ })).toBeVisible();

  await page.goto("/t/alpha/calendar?search=Lee");
  await expect(column(page, "Lee Chan").getByRole("button", { name: /Rachel Cole · AC repair · In progress/ })).not.toHaveAttribute("aria-roledescription", "draggable");
});

// MVP-F7, done when 2: a day with 20 employees and 200 visits scrolls and drags without visible delay. The busy day is
// four weeks ahead, then the next weekday (src/mocks/orders.ts). Tests run on a dev server, which is several times
// slower than a production build, so the limits are those of a person noticing a delay, not of a fast machine.

/** A press whose answer takes longer than this is seen as slow, in ms. A dev server on CI is 2 to 3 times slower than locally. */
const NOTICED_MS = 200;
/** Long enough for a drop to be saved and the page to load again on a slow machine, in ms. */
const SETTLE_MS = 3000;
/** Two frames at 60 frames a second: most frames while dragging must not be slower. */
const SMOOTH_FRAME_MS = 34;
/** Steps of the drag: about 40 frames, so a single late frame does not decide the 95th percentile. */
const DRAG_STEPS = 40;

function busyDay(): string {
  const base = Date.parse(`${today()}T12:00:00Z`) + 28 * DAY_MS;
  for (let offset = 1; ; offset++) {
    const weekday = new Date(base + offset * DAY_MS).getUTCDay();
    if (weekday !== 0 && weekday !== 6) return new Date(base + offset * DAY_MS).toISOString().slice(0, 10);
  }
}

// The tag @speed runs it in the project "speed" of playwright.config.ts, after all other tests (#79).
test("a day with 20 employees and 200 visits scrolls and drags without visible delay", { tag: "@speed" }, async ({ page }) => {
  // Up to 3 tries of up to about 20 s each: the idle looks with their pauses, the drag and the wait after the drop.
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await signIn(page, "Owner", `/t/alpha/calendar?day=${busyDay()}`);
  const region = page.getByRole("region", { name: /Visits of/ });
  await expect(region.getByRole("group")).toHaveCount(20);
  await expect(region.getByRole("button")).toHaveCount(200);
  const where = async () => {
    const box = (await column(page, "Alex Baker").getByRole("button").first().boundingBox())!;
    return { box, start: { x: box.x + box.width / 2, y: box.y + 10 } };
  };
  const target = (await column(page, "Blair Adams").boundingBox())!;

  // A first drag, given up with Escape, runs the code of dragging once: a dev server compiles it on first use.
  const first = await where();
  await page.mouse.move(first.start.x, first.start.y);
  await page.mouse.down();
  for (let index = 1; index <= 5; index++) await page.mouse.move(first.start.x + index * 10, first.start.y + index * 10);
  await page.keyboard.press("Escape");
  await page.mouse.up();

  // From here on: long tasks of the page, and the time of each frame. Each try starts both lists anew.
  await page.evaluate(() => {
    const record = window as unknown as { tasks: number[]; frames: number[] };
    record.tasks = [];
    record.frames = [];
    new PerformanceObserver((list) => list.getEntries().forEach((entry) => record.tasks.push(entry.duration))).observe({ type: "longtask" });
    let last = performance.now();
    const frame = (now: number) => {
      record.frames.push(now - last);
      last = now;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });

  // Up to 3 tries, each scrolling, then dragging one visit of Alex Baker to Blair Adams and dropping it. A real
  // regression is slow on every try (e2e/speed.ts).
  const numbers = await measureWithinBudgets(
    "Busy day",
    async () => {
      // Measured only on a runner that draws the idle page smoothly; on a runner that never does, the test fails as
      // inconclusive (e2e/speed.ts).
      await waitForSmoothRunner(() => idleFrames(page), (ms) => page.waitForTimeout(ms), report);
      await page.evaluate(() => {
        const record = window as unknown as { tasks: number[]; frames: number[] };
        record.tasks = [];
        record.frames = [];
      });
      await region.hover();
      for (let index = 0; index < 10; index++) await page.mouse.wheel(0, 120);
      for (let index = 0; index < 10; index++) await page.mouse.wheel(0, -120);
      const { box, start } = await where();
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x + 10, start.y);
      // Frames count while the visit moves: from its pick-up to its drop.
      const moving = await page.evaluate(() => (window as unknown as { frames: number[] }).frames.length);
      for (let index = 1; index <= DRAG_STEPS; index++) {
        await page.mouse.move(start.x + ((target.x - box.x) * index) / DRAG_STEPS, start.y + (HOUR_PX * index) / DRAG_STEPS);
      }
      const dropped = await page.evaluate(() => (window as unknown as { frames: number[] }).frames.length);
      await page.mouse.up();
      // The drop saves and loads the page again. The test waits without looking into the page: that runs in the page
      // and would be a long task itself.
      await page.waitForTimeout(SETTLE_MS);

      const { tasks, frames } = await page.evaluate(
        ({ from, to }) => {
          const record = window as unknown as { tasks: number[]; frames: number[] };
          return { tasks: record.tasks, frames: record.frames.slice(from, to) };
        },
        { from: moving, to: dropped },
      );
      return { "longest task": Math.round(Math.max(0, ...tasks)), "95 % of frames while dragging": percentile95(frames), "frames while dragging": frames.length };
    },
    { "longest task": NOTICED_MS, "95 % of frames while dragging": SMOOTH_FRAME_MS },
    report,
    // A drag with few frames has had few chances to meet a slow one: no measurement.
    { "frames while dragging": DRAG_STEPS / 2 },
  );
  expect(numbers["longest task"]).toBeLessThan(NOTICED_MS);
  expect(numbers["95 % of frames while dragging"]).toBeLessThan(SMOOTH_FRAME_MS);
});

// MVP-F7: changes of other people appear live, and after a lost connection the calendar loads again. The visit of
// Casey Baker on the next weekday exists for this test only.
test("a move in another browser appears at once, also after a lost connection", async ({ page, browser }) => {
  const day = nextWeekday();
  const address = `/t/alpha/calendar?day=${day}&search=Casey`;
  await signIn(page, "Owner", address);
  await expect(column(page, "Casey Baker").getByRole("button", { name: /09:00–09:30 · Kim Moss/ })).toBeVisible();

  const other = await browser.newContext();
  const office = await other.newPage();
  await signIn(office, "Admin", address);
  const moveTo = async (start: string) => {
    await column(office, "Casey Baker").getByRole("button", { name: /Kim Moss/ }).click();
    const visit = panel(office, "Kim Moss");
    await visit.getByRole("button", { name: "Move" }).click();
    await visit.getByLabel("Start").fill(start);
    await visit.getByRole("button", { name: "Move" }).click();
    // Two moves follow each other; the toast of the first may still show under load.
    await expect(office.getByRole("status").getByText("The visit was moved.").last()).toBeVisible();
    await visit.getByRole("button", { name: "Close" }).click();
  };

  await moveTo("12:00");
  await expect(column(page, "Casey Baker").getByRole("button", { name: /12:00–12:30 · Kim Moss/ })).toBeVisible();

  await page.context().setOffline(true);
  await moveTo("14:00");
  await page.context().setOffline(false);
  await expect(column(page, "Casey Baker").getByRole("button", { name: /14:00–14:30 · Kim Moss/ })).toBeVisible();
  await other.close();
});

// #182: a member limited to a location sees only the visits there, as the server shows them. The visit of Casey Diaz
// at South on the next weekday exists for this test only; every other visit is at North.
test("a member limited to one location sees only that location's visits", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Admin", `/t/alpha/calendar?day=${day}&search=Casey`, "South");
  await expect(column(page, "Casey Diaz").getByRole("button", { name: /10:00–11:30 · Rachel Cole · Drain cleaning/ })).toBeVisible();
  // Casey Baker works at every location, so the column shows, but the visit at North does not.
  await expect(column(page, "Casey Baker")).toBeVisible();
  await expect(column(page, "Casey Baker").getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Kim Moss/ })).toHaveCount(0);
});

// #254: the history of an order shows a move of its visit in the calendar. The visit of Casey Baker exists for this test.
test("a move in the calendar shows in the history of the order, with who made it", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=${encodeURIComponent("Casey Baker")}`);
  await column(page, "Casey Baker")
    .getByRole("button", { name: /Kim Moss · Camera check/ })
    .click();
  const visit = panel(page, "Kim Moss");
  await visit.getByRole("button", { name: "Move" }).click();
  await visit.getByLabel("Start").fill("10:00");
  await visit.getByRole("button", { name: "Move" }).click();
  await expect(page.getByRole("status").getByText("The visit was moved.")).toBeVisible();
  await visit.getByRole("link", { name: /Open order SO-\d+/ }).click();
  await expect(page.getByRole("heading", { name: /^Order SO-\d+$/, level: 1 })).toBeVisible();
  const history = page.locator("main").getByRole("region", { name: "History" });
  // Newest first: the move just made, by the owner.
  const newest = history.getByRole("listitem").first();
  await expect(newest).toContainText("Visit moved");
  await expect(newest).toContainText("Dana Brooks · ");
});

// #284: a toast shows above the open panel, and closing it leaves the panel open. The visit of Casey Cruz on the next
// weekday exists for this test only.
test("a toast shows above the open visit panel, and its Close leaves the panel open", async ({ page }) => {
  const day = nextWeekday();
  await signIn(page, "Owner", `/t/alpha/calendar?day=${day}&search=${encodeURIComponent("Casey Cruz")}`);
  await column(page, "Casey Cruz")
    .getByRole("button", { name: /Rachel Cole/ })
    .click();
  const visit = panel(page, "Rachel Cole");
  await visit.getByRole("button", { name: "Move" }).click();
  // Another time than the one it has, also when a try before moved it.
  const start = (await visit.getByLabel("Start").inputValue()) === "11:00" ? "12:00" : "11:00";
  await visit.getByLabel("Start").fill(start);
  await visit.getByRole("button", { name: "Move" }).click();
  const toast = page.getByRole("status").getByText("The visit was moved.");
  await expect(toast).toBeVisible();
  // A normal click, not a forced one: it fails while the panel covers the toast.
  await page.getByRole("status").getByRole("button", { name: "Close" }).click({ timeout: 3_000 });
  await expect(toast).toHaveCount(0);
  await expect(visit).toBeVisible();
});
