import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, scrollsSideways, signIn } from "./helpers";

// PILOT-F8.1: the shifts page /team/shifts with the mock API. The shifts of alpha are in src/mocks/shifts.ts: this
// week Dina Roy works Mon, Tue, Thu, Fri 8–16 and Sat 9–13, Ivan Petrov Mon–Wed 12–20; last week Lee Chan worked
// Mon–Fri 8–16 too. Lee is sick tomorrow (src/mocks/schedule.ts).
// The tests change the same week of the mock, so they run in this order: each one counts on what the ones before left.
test.describe.configure({ mode: "serial" });

const ZONE = "America/Los_Angeles";
const DAY_MS = 86_400_000;
const PAGE = "/t/alpha/team/shifts";
const dateIn = (instant: number) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(new Date(instant));
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
/** The Monday of this week in the zone of alpha, as the page counts weeks. */
function monday(): string {
  const today = dateIn(Date.now());
  return addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
}
/** A day of this week as the page names it, such as "Thu, Dec 24": 0 is Monday. */
const day = (index: number) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${addDays(monday(), index)}T12:00:00Z`));

const drawer = (page: Page) => page.getByRole("dialog");
const row = (page: Page, name: string) => page.getByRole("row", { name: new RegExp(`^${name}`) });

test("the week shows a row per employee, with shifts, time off, and those for whom the opening hours count", async ({ page }) => {
  await signIn(page, "Owner", PAGE);
  await expect(page.getByRole("heading", { name: "Shifts", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: `${day(0)} – ${day(6)}` })).toBeVisible();
  await expect(row(page, "Dina Roy").getByRole("button", { name: /^Change the shift of Dina Roy/ })).toHaveCount(5);
  await expect(row(page, "Dina Roy").getByRole("button", { name: `Change the shift of Dina Roy on ${day(5)}, 9–13` })).toBeVisible();
  await expect(row(page, "Ivan Petrov").getByRole("button", { name: /12–20/ })).toHaveCount(3);
  await expect(page.getByText(/have no shift this week\. The opening hours count\./)).toContainText("and");
  await expect(row(page, "Alex Adams")).toContainText("Opening hours");
  await expectNoAxeErrors(page);

  await page.getByRole("link", { name: "Previous week" }).click();
  await expect(page).toHaveURL(new RegExp(`week=${addDays(monday(), -7)}`));
  await expect(row(page, "Lee Chan").getByRole("button", { name: /8–16/ })).toHaveCount(5);
  await page.getByRole("link", { name: "This week" }).click();
  await expect(row(page, "Ivan Petrov").getByRole("button", { name: /12–20/ })).toHaveCount(3);
});

test("a shift is added with two clicks, also on other days, and a refused day is named", async ({ page }) => {
  await signIn(page, "HR", PAGE);
  await page.getByRole("button", { name: `Add a shift for Ivan Petrov on ${day(3)}` }).click();
  // The times of Ivan's other shifts come first.
  await expect(drawer(page).getByLabel("From")).toHaveValue("12:00");
  await expect(drawer(page).getByLabel("To", { exact: true })).toHaveValue("20:00");
  await drawer(page).getByLabel(day(2)).check();
  await drawer(page).getByLabel(day(4)).check();
  await drawer(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").getByText("The shifts of Ivan Petrov are saved on 2 days.")).toBeVisible();
  await expect(page.getByText("Some shifts were not saved")).toBeVisible();
  await expect(page.getByText(`${day(2)}: The employee has another shift at this time.`)).toBeVisible();
  await expect(row(page, "Ivan Petrov").getByRole("button", { name: /12–20/ })).toHaveCount(5);
});

test("Copy last week fills the week, skips time off and planned shifts, and lists them", async ({ page }) => {
  // Lee is sick tomorrow; it is a day of his last week only from Tuesday to Friday of this week.
  const tomorrow = addDays(dateIn(Date.now()), 1);
  const sickDay = tomorrow > monday() && tomorrow <= addDays(monday(), 4);
  await signIn(page, "Owner", PAGE);
  await page.getByRole("button", { name: "Copy last week" }).click();
  await expect(page.getByRole("dialog", { name: "Copy last week?" })).toContainText(sickDay ? "4 shifts of last week are added" : "5 shifts of last week are added");
  await page.getByRole("dialog", { name: "Copy last week?" }).getByRole("button", { name: "Copy last week" }).click();

  const report = page.getByRole("alert").filter({ hasText: "Last week is copied" });
  await expect(report).toContainText(sickDay ? "4 shifts copied." : "5 shifts copied.");
  await expect(report).toContainText(`Skipped, planned already: Dina Roy on ${day(0)}`);
  if (sickDay) await expect(report).toContainText("Skipped for time off: Lee Chan on");
  await expect(row(page, "Lee Chan").getByRole("button", { name: /8–16/ })).toHaveCount(sickDay ? 4 : 5);
  await expect(page.getByRole("button", { name: "Copy last week" })).toBeDisabled();
});

test("a shift is changed, a wrong time is refused, and the shift is deleted", async ({ page }) => {
  await signIn(page, "Owner", PAGE);
  await page.getByRole("button", { name: `Change the shift of Dina Roy on ${day(0)}, 8–16` }).click();
  await drawer(page).getByLabel("To", { exact: true }).fill("15:00");
  await drawer(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").getByText("The shift of Dina Roy is saved.")).toBeVisible();

  // Monday of Ivan overlaps: the form keeps the input and names the reason.
  await page.getByRole("button", { name: `Change the shift of Dina Roy on ${day(0)}, 8–15` }).click();
  await drawer(page).getByLabel("Employee").selectOption({ label: "Ivan Petrov" });
  await drawer(page).getByRole("button", { name: "Save" }).click();
  await expect(drawer(page).getByText("The employee has another shift at this time.")).toBeVisible();
  await drawer(page).getByLabel("Employee").selectOption({ label: "Dina Roy" });

  await drawer(page).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("dialog", { name: "Delete this shift?" })).toContainText(`Dina Roy has no shift on ${day(0)} from 8–15 any more.`);
  await page.getByRole("dialog", { name: "Delete this shift?" }).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status").getByText("The shift was deleted.")).toBeVisible();
  await expect(row(page, "Dina Roy").getByRole("button", { name: /^Change the shift of Dina Roy/ })).toHaveCount(4);
  await expect(row(page, "Dina Roy").getByRole("cell").first()).toContainText("Free");
});

test("the office reads the week without changing it, and a specialist has no page", async ({ page }) => {
  await signIn(page, "Operations", PAGE);
  await expect(row(page, "Dina Roy")).toContainText("8–16");
  await expect(page.getByRole("button", { name: "Add shift" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Copy last week" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Change the shift/ })).toHaveCount(0);
  await expect(page.getByRole("navigation").getByRole("link", { name: "Shifts" })).toBeVisible();

  await signIn(page, "Specialist", "/t/alpha/work");
  expect((await page.goto(PAGE))?.status()).toBe(404);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("each employee is a card with the days, and a shift is added from it", async ({ page }) => {
    await signIn(page, "Owner", PAGE);
    const card = page.getByRole("listitem").filter({ hasText: "Dina Roy" });
    await expect(card.getByRole("button", { name: /^Change the shift of Dina Roy/ })).toHaveCount(4);
    expect(await scrollsSideways(page)).toBe(false);
    await expectNoAxeErrors(page);

    await card.getByRole("button", { name: `Add a shift for Dina Roy on ${day(6)}` }).click();
    await drawer(page).getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status").getByText("The shift of Dina Roy is saved.")).toBeVisible();
    await expect(card.getByRole("button", { name: `Change the shift of Dina Roy on ${day(6)}, 9–13` })).toBeVisible();
  });
});
