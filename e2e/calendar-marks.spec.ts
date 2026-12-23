import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, scrollsSideways, signIn } from "./helpers";

// PILOT-F8.4 and F8.5 (#455, #456), with the mock API: the calendar names why a visit no longer fits and the travel to
// the next visit, and a service that needs two skills is offered to the team that must come together. On the next
// weekday Emery Cruz has two visits 10 minutes apart at two customers, and Casey Diaz cleans a drain at South without
// the skill Plumbing (src/mocks/orders.ts). These tests change nothing in the calendar.

const ZONE = "America/Los_Angeles";
const DAY_MS = 86_400_000;
const SOUTH = "01960000-0000-7000-8000-0000000f0000";

/** The next Monday to Friday after today in the zone of alpha, as src/mocks/orders.ts finds it. */
function nextWeekday(): string {
  const base = Date.parse(`${new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(new Date())}T12:00:00Z`);
  for (let offset = 1; ; offset++) {
    const weekday = new Date(base + offset * DAY_MS).getUTCDay();
    if (weekday !== 0 && weekday !== 6) return new Date(base + offset * DAY_MS).toISOString().slice(0, 10);
  }
}

const column = (page: Page, name: string) => page.getByRole("group", { name, exact: true });

/** The moment of a time of a day in the zone of alpha, in ISO. */
function momentIn(day: string, time: string): string {
  const guess = new Date(`${day}T${time}:00Z`);
  const name = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, timeZoneName: "longOffset" }).formatToParts(guess).find((part) => part.type === "timeZoneName")!.value;
  return new Date(`${day}T${time}:00${name.replace("GMT", "") || "Z"}`).toISOString();
}

test("visits that leave too little time to travel are marked, with the minutes to the next one", async ({ page }) => {
  await signIn(page, "Owner", `/t/alpha/calendar?day=${nextWeekday()}&search=${encodeURIComponent("Emery Cruz")}`);
  const first = column(page, "Emery Cruz").getByRole("button", { name: /^09:00–10:00 · No customer/ });
  await expect(first).toHaveAccessibleName(/Too little time to travel · 30 min to the next visit$/);
  // The block shows the reason under the visit; its whole label for screen readers names it too.
  await expect(first.getByText("Too little time to travel").first()).toBeVisible();
  await expect(column(page, "Emery Cruz").getByRole("button", { name: /^10:10–11:00 · No customer.*Too little time to travel$/ })).toBeVisible();
  await expectNoAxeErrors(page);

  await first.click();
  const panel = page.getByRole("dialog", { name: "Visit of No customer" });
  await expect(panel.getByText("This visit no longer fits")).toBeVisible();
  await expect(panel.getByRole("listitem").filter({ hasText: "Too little time to travel" })).toBeVisible();
  await expect(panel.getByText("30 min to the next visit")).toBeVisible();
  await expectNoAxeErrors(page);
});

test("a visit without the skill its service needs is marked", async ({ page }) => {
  await signIn(page, "Owner", `/t/alpha/calendar?day=${nextWeekday()}&search=Casey&location=${SOUTH}`);
  const drain = column(page, "Casey Diaz").getByRole("button", { name: /10:00–11:30 · Rachel Cole · Drain cleaning/ });
  await expect(drain).toHaveAccessibleName(/· Missing skill$/);
  await drain.click();
  await expect(page.getByRole("dialog", { name: "Visit of Rachel Cole" }).getByRole("listitem").filter({ hasText: "Missing skill" })).toBeVisible();
});

test("a service that needs two skills is offered to the team that must come together, and held for both", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/orders/new");
  await page.getByRole("combobox", { name: "Customer" }).fill("Kim");
  await page.getByRole("option", { name: /Kim Moss/ }).first().click();
  await page.getByLabel("Service 1", { exact: true }).selectOption({ label: "AC repair" });
  const times = page.getByRole("group", { name: "Free times" }).getByRole("button");
  await expect(times.first()).toContainText("Together: Ivan Petrov + Lee Chan");
  await expectNoAxeErrors(page);
  await times.first().click();
  await expect(page.getByText(/Held for you: .+, Ivan Petrov, Lee Chan\. \d+ min left\./)).toBeVisible();
});

// PILOT-F8.5 (#456): a refused move names its reason, and the time choice leaves room to travel and shows it.

test("a move that leaves too little time to travel is refused with the minutes, and the visit stays", async ({ page }) => {
  await signIn(page, "Owner", `/t/alpha/calendar?day=${nextWeekday()}&search=${encodeURIComponent("Emery Cruz")}`);
  // The visit at 10:10 starts 10 minutes after the one before, at another customer. A step of 15 minutes leaves 25.
  await column(page, "Emery Cruz").getByRole("button", { name: /^10:10–11:00 · No customer/ }).focus();
  const live = page.locator("[id^=DndLiveRegion]");
  await page.keyboard.press("Space");
  await expect(live).toContainText("No customer: ");
  await page.keyboard.press("ArrowDown");
  await expect(live).toContainText("No customer: 10:25, Emery Cruz.");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").getByText("The visit was not moved: There is too little time to travel: 30 minutes are needed, 25 are free.")).toBeVisible();
  await expect(column(page, "Emery Cruz").getByRole("button", { name: /^10:10–11:00 · No customer/ })).toBeVisible();
});

test("a move to someone without the skill is refused and names the skill", async ({ page }) => {
  await signIn(page, "Owner", `/t/alpha/calendar?day=${nextWeekday()}&search=Casey&location=${SOUTH}`);
  await column(page, "Casey Diaz").getByRole("button", { name: /10:00–11:30 · Rachel Cole · Drain cleaning/ }).click();
  const panel = page.getByRole("dialog", { name: "Visit of Rachel Cole" });
  await panel.getByRole("button", { name: "Move", exact: true }).click();
  await panel.getByLabel("Start").fill("14:00");
  await panel.getByRole("button", { name: "Move", exact: true }).click();
  await expect(panel.getByText("No one on this visit has these skills: Plumbing.")).toBeVisible();
  await expectNoAxeErrors(page);
});

test("choosing a time after a visit leaves room to travel there, and shows the travel", async ({ page }) => {
  // From noon: Dina Roy works at Kim Moss until 12:00, so at Rachel Cole her first free time starts at 12:30.
  await signIn(page, "Owner", `/t/alpha/orders/new?at=${encodeURIComponent(momentIn(nextWeekday(), "12:00"))}`);
  await page.getByRole("combobox", { name: "Customer" }).fill("Rachel");
  await page.getByRole("option", { name: /Rachel Cole/ }).first().click();
  await page.getByLabel("Service 1", { exact: true }).selectOption({ label: "Drain cleaning" });
  await page.getByLabel("Employee", { exact: true }).selectOption({ label: "Dina Roy" });
  const first = page.getByRole("group", { name: "Free times" }).getByRole("button").first();
  await expect(first).toContainText("12:30");
  await expect(first).toContainText("Dina Roy · 30 min travel before");
  await expectNoAxeErrors(page);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the list of the day names the reasons and the travel", async ({ page }) => {
    await signIn(page, "Owner", `/t/alpha/calendar?day=${nextWeekday()}&search=${encodeURIComponent("Emery Cruz")}`);
    const first = page.getByRole("button", { name: /^09:00–10:00 · No customer/ });
    await expect(first.getByText("Too little time to travel")).toBeVisible();
    await expect(first.getByText("30 min to the next visit")).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);
    await expectNoAxeErrors(page);
  });
});
