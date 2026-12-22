import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// MVP-F7, part time off: the page /team/time-off with the mock API. The time off of alpha is in src/mocks/schedule.ts.
// The busy day, four weeks ahead and then the next weekday, has ten visits of Casey Adams (src/mocks/orders.ts).

const ZONE = "America/Los_Angeles";
const DAY_MS = 86_400_000;
const dateIn = (instant: number) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(new Date(instant));
const today = () => dateIn(Date.now());

function busyDay(): string {
  const base = Date.parse(`${today()}T12:00:00Z`) + 28 * DAY_MS;
  for (let offset = 1; ; offset++) {
    const weekday = new Date(base + offset * DAY_MS).getUTCDay();
    if (weekday !== 0 && weekday !== 6) return new Date(base + offset * DAY_MS).toISOString().slice(0, 10);
  }
}

const drawer = (page: Page) => page.getByRole("dialog");
const row = (page: Page, name: string, kind: string) => page.getByRole("row", { name: new RegExp(`${name} ${kind}`) });

test("the list shows time off from today, by employee, with the filters in the address", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/team/time-off");
  await expect(row(page, "Lee Chan", "Sick")).toBeVisible();
  await expect(row(page, "Alex Cruz", "Other")).toContainText("15:00");
  await expect(row(page, "Dina Roy", "Vacation")).toBeVisible();
  await expectNoAxeErrors(page);

  await page.getByLabel("Employee").selectOption({ label: "Dina Roy" });
  await expect(page).toHaveURL(/employee=/);
  await expect(row(page, "Lee Chan", "Sick")).toHaveCount(0);
  await expect(row(page, "Dina Roy", "Vacation")).toBeVisible();
  await page.getByLabel("Period").selectOption({ label: "Past year" });
  await expect(page.getByText("No time off matches the filters.")).toBeVisible();
});

test("saving time off over visits names them and links to the calendar, where they are marked", async ({ page }) => {
  const day = busyDay();
  await signIn(page, "HR", "/t/alpha/team/time-off");
  await page.getByRole("button", { name: "Add time off" }).click();
  await drawer(page).getByLabel("Employee").selectOption({ label: "Casey Adams" });
  await drawer(page).getByLabel("Kind").selectOption({ label: "Sick" });
  await drawer(page).getByLabel("From").fill(day);
  await drawer(page).getByLabel("To").fill(day);
  await drawer(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").getByText("Time off of Casey Adams is saved.")).toBeVisible();
  await expect(page.getByText("Casey Adams has 10 visits in this time:")).toBeVisible();

  await page.getByRole("link", { name: /Open the calendar on/ }).click();
  await expect(page).toHaveURL(new RegExp(`/calendar\\?day=${day}&search=Casey`));
  const column = page.getByRole("group", { name: "Casey Adams", exact: true });
  // A retry saves the same day again, so the column may show the time off of the first try too.
  await expect(column.getByText("Time off · sick").first()).toBeVisible();
  await expect(column.getByRole("button", { name: /In time off/ })).toHaveCount(10);
});

test("time off of some hours is checked, saved without visits, changed and deleted", async ({ page }) => {
  const tomorrow = dateIn(Date.now() + DAY_MS);
  await signIn(page, "Owner", "/t/alpha/team/time-off");
  await page.getByRole("button", { name: "Add time off" }).click();
  await drawer(page).getByLabel("Employee").selectOption({ label: "Ivan Petrov" });
  await drawer(page).getByLabel("From", { exact: true }).fill(tomorrow);
  await drawer(page).getByLabel("To", { exact: true }).fill(tomorrow);
  await drawer(page).getByLabel("Whole days").uncheck();
  await drawer(page).getByLabel("From time").fill("14:00");
  await drawer(page).getByLabel("To time").fill("10:00");
  await drawer(page).getByRole("button", { name: "Save" }).click();
  await expect(drawer(page).getByText("The end must be after the start.")).toBeVisible();
  await drawer(page).getByLabel("To time").fill("17:00");
  await drawer(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Ivan Petrov has no visits in this time.")).toBeVisible();
  await expect(row(page, "Ivan Petrov", "Vacation")).toContainText("14:00");

  await page.getByRole("button", { name: "Edit time off of Ivan Petrov" }).click();
  await expect(drawer(page).getByLabel("From time")).toHaveValue("14:00");
  await drawer(page).getByLabel("Kind").selectOption({ label: "Unpaid" });
  await drawer(page).getByRole("button", { name: "Save" }).click();
  await expect(row(page, "Ivan Petrov", "Unpaid")).toBeVisible();

  await page.getByRole("button", { name: "Delete time off of Ivan Petrov" }).click();
  await page.getByRole("dialog", { name: "Delete this time off?" }).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status").getByText("The time off was deleted.")).toBeVisible();
  await expect(page.getByRole("row", { name: /Ivan Petrov/ })).toHaveCount(0);
});

test("saved time off whose visits could not be checked says so, rather than that there are none", async ({ page }) => {
  const later = dateIn(Date.now() + 3 * DAY_MS);
  await signIn(page, "Owner", "/t/alpha/team/time-off");
  // The check of the visits fails, as with a lost connection right after the save.
  await page.route("**/t/alpha/graphql", (route) =>
    route.request().postDataJSON()?.operationName === "TimeOffVisits" ? route.fulfill({ status: 503, body: "" }) : route.continue(),
  );
  await page.getByRole("button", { name: "Add time off" }).click();
  await drawer(page).getByLabel("Employee").selectOption({ label: "Ivan Petrov" });
  await drawer(page).getByLabel("From", { exact: true }).fill(later);
  await drawer(page).getByLabel("To", { exact: true }).fill(later);
  await drawer(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The visits of Ivan Petrov in this time could not be checked. Look at the calendar before the time off starts.")).toBeVisible();
  await expect(page.getByText("Ivan Petrov has no visits in this time.")).toHaveCount(0);
  await page.unrouteAll();
  await page.getByRole("button", { name: "Delete time off of Ivan Petrov" }).click();
  await page.getByRole("dialog", { name: "Delete this time off?" }).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status").getByText("The time off was deleted.")).toBeVisible();
});

test("only owner, admin and HR enter time off", async ({ page }) => {
  await signIn(page, "Operations", "/t/alpha/calendar");
  await expect(page.getByRole("navigation", { name: "Main menu" }).getByRole("link", { name: "Time off" })).toHaveCount(0);
  await page.goto("/t/alpha/team/time-off");
  await expect(page.getByText("This no longer exists, or you have no access.")).toBeVisible();
});
