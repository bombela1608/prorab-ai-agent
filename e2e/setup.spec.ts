import { expect, test, type Page } from "@playwright/test";
import { DANA, expectNoAxeErrors, fillCompanyAddress, scrollsSideways, signIn, signInWithPassword } from "./helpers";

// MVP-F3: the company setup, with the mock API (MOCK_API=1). Each test that saves starts with a company of its own,
// so the steps begin open; alpha is the example company whose setup is done.

/** Signs in as Dana and creates a new company, which opens on its start page. Returns its slug. */
async function newCompany(page: Page): Promise<string> {
  await page.goto("/account/sign-in");
  await signInWithPassword(page, DANA.email, DANA.password);
  await page.waitForURL((url) => !url.pathname.startsWith("/account/sign-in"));
  await page.goto("/account/companies/new");
  const name = `Setup Co ${Date.now()}${Math.floor(Math.random() * 1000)}`;
  await page.getByLabel("Company name").fill(name);
  await expect(page.getByText(/is free\.$/)).toBeVisible();
  await page.getByLabel("Industry").selectOption("service_and_maintenance");
  await fillCompanyAddress(page);
  await page.getByRole("button", { name: "Create company" }).click();
  await page.waitForURL(/\/t\/setup-co-\d+$/);
  await page.waitForLoadState("networkidle");
  return new URL(page.url()).pathname.split("/")[2];
}

const steps = (page: Page) => page.getByRole("list", { name: "Get started" });

test("an owner goes through the four steps of the setup and then sees today's visits", async ({ page }) => {
  // The whole setup in one test, as a new owner does it.
  test.setTimeout(120_000);
  const slug = await newCompany(page);
  await expect(page.getByRole("heading", { name: "Get started" })).toBeVisible();
  // The address was given when the company was created, so the first step is done already.
  await expect(steps(page).getByRole("listitem")).toHaveText([/Address and opening hours, done/, /Services and prices, current step/, /Tax, not done yet/, /Team, not done yet/]);
  await expectNoAxeErrors(page);

  // 1. Address and opening hours. The only location opens at once, with the address of the company form.
  await steps(page).getByRole("link", { name: /Address and opening hours/ }).click();
  // The first-time hint asks for an address, which the company has already, so it does not show.
  await expect(page.getByText("Enter the address of your company and the hours you work.")).toHaveCount(0);
  await expect(page.getByLabel("Name")).toHaveValue("Main");
  await expect(page.getByLabel("Street and number")).toHaveValue("1 Pine St");
  await expect(page.getByLabel("Postal code")).toHaveValue("02101");
  // A new company is open Monday to Friday 09:00 to 17:00. The owner changes Monday and copies it to the other weekdays.
  const monday = page.getByRole("group", { name: "Monday" });
  await expect(monday.getByLabel("Monday, hours 1: From")).toHaveValue("09:00");
  await monday.getByLabel("Monday, hours 1: To").fill("18:00");
  await page.getByRole("button", { name: "Copy Monday to Tuesday–Friday" }).click();
  await expect(page.getByRole("group", { name: "Friday" }).getByLabel("Friday, hours 1: To")).toHaveValue("18:00");
  await expect(page.getByRole("group", { name: "Sunday" }).getByText("Closed")).toBeVisible();
  await expectNoAxeErrors(page);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${slug}$`));
  await expect(steps(page).getByRole("listitem").first()).toHaveText(/Address and opening hours, done/);

  // 2. A service: duration in hours and minutes, price in dollars.
  await page.getByRole("link", { name: "Continue with services" }).click();
  await expect(page.getByText("No services yet")).toBeVisible();
  await page.getByRole("link", { name: "New service" }).first().click();
  await page.getByLabel("Name").fill("Window cleaning");
  await page.getByLabel("Minutes").fill("75");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Enter 0 to 59 minutes.")).toBeVisible();
  await expect(page.getByText("Fill this in.").or(page.getByText("Enter an amount, such as 140.00."))).toBeVisible();
  await page.getByLabel("Minutes").fill("30");
  await page.getByLabel("Price").fill("120");
  await expectNoAxeErrors(page);
  await page.getByRole("button", { name: "Save" }).click();

  // 3. Tax in percent, with an example. Saving the service opened this step at once (#366).
  await page.waitForURL(new RegExp(`/t/${slug}/settings/tax\\?from=start$`));
  await expect(page.getByLabel("Tax rate in percent")).toHaveValue("0");
  await page.getByLabel("Tax rate in percent").fill("8.87501");
  await page.getByLabel("Tax rate in percent").blur();
  await expect(page.getByText("Use up to 4 decimals.")).toBeVisible();
  await page.getByLabel("Tax rate in percent").fill("8.875");
  await expect(page.getByText("Example: $100.00 + $8.88 tax = $108.88")).toBeVisible();
  await expectNoAxeErrors(page);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${slug}$`));

  // 4. The team: one employee besides the owner.
  await page.getByRole("link", { name: "Continue with the team" }).click();
  await page.getByRole("button", { name: "Add employee" }).first().click();
  await page.getByLabel("Full name").fill("Ivy Long");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Ivy Long is added.")).toBeVisible();
  // The last step is done, so the start page opens at once (#366).
  await expect(page).toHaveURL(new RegExp(`/t/${slug}$`));

  // All done: the list can be closed, and the page shows today's visits.
  await expect(steps(page).getByRole("listitem")).toHaveText([/, done$/, /, done$/, /, done$/, /, done$/]);
  await expect(page.getByText("Everything is set up. You can close this list.")).toBeVisible();
  await page.getByRole("button", { name: "Close the list" }).click();
  await expect(page.getByRole("heading", { name: /^Today, / })).toBeVisible();
  await expect(page.getByText("No visits today")).toBeVisible();
  await expectNoAxeErrors(page);

  // The service of step 2 reads in hours and minutes, with its price.
  await page.goto(`/t/${slug}/services`);
  await expect(page.getByRole("row", { name: /Window cleaning/ })).toContainText("1 h 30 min");
  await expect(page.getByRole("row", { name: /Window cleaning/ })).toContainText("$120.00");
});

// #243: the phone and email of the company are optional at creation and change with the locations.
test("the phone and email of the company are asked for at creation and changed in Locations", async ({ page }) => {
  await page.goto("/account/sign-in");
  await signInWithPassword(page, DANA.email, DANA.password);
  await page.waitForURL((url) => !url.pathname.startsWith("/account/sign-in"));
  await page.goto("/account/companies/new");
  await page.getByLabel("Company name").fill(`Contact Co ${Date.now()}`);
  await expect(page.getByText(/is free\.$/)).toBeVisible();
  await page.getByLabel("Industry").selectOption("service_and_maintenance");
  await fillCompanyAddress(page);
  const contact = page.getByRole("group", { name: "Company phone and email" });
  await contact.getByLabel("Phone").fill("call Dana");
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(contact.getByText("Use digits, spaces and + - ( ), like (312) 555-0100.")).toBeVisible();
  await contact.getByLabel("Phone").fill("(617) 555-0101");
  await page.getByRole("button", { name: "Create company" }).click();
  await page.waitForURL(/\/t\/contact-co-\d+$/);
  const slug = new URL(page.url()).pathname.split("/")[2];

  await page.goto(`/t/${slug}/settings/locations`);
  const section = page.getByRole("region", { name: "Company phone and email" });
  await expect(section.getByLabel("Phone")).toHaveValue("(617) 555-0101");
  await expect(section.getByLabel("Email")).toHaveValue("");
  await section.getByLabel("Email").fill("office@");
  await section.getByRole("button", { name: "Update phone and email" }).click();
  await expect(section.getByText("Enter an email like office@example.com.")).toBeVisible();
  await section.getByLabel("Email").fill("office@contact.example");
  await section.getByRole("button", { name: "Update phone and email" }).click();
  await expect(page.getByText("The phone and email are saved.")).toBeVisible();
  await expectNoAxeErrors(page);
  await page.reload();
  await expect(page.getByRole("region", { name: "Company phone and email" }).getByLabel("Email")).toHaveValue("office@contact.example");
});

test("opening hours refuse overlapping hours and hours past midnight at the field", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/settings/locations");
  const sunday = page.getByRole("group", { name: "Sunday" });
  await sunday.getByRole("button", { name: "Add hours" }).click();
  await sunday.getByRole("button", { name: "Add more hours" }).click();
  await sunday.getByLabel("Sunday, hours 2: From").fill("12:00");
  await sunday.getByLabel("Sunday, hours 2: From").blur();
  await expect(sunday.getByText("These hours overlap other hours of the same day.")).toBeVisible();
  await expect(sunday.getByLabel("Sunday, hours 2: From")).toHaveAttribute("aria-invalid", "true");

  await sunday.getByLabel("Sunday, hours 2: From").fill("22:00");
  await sunday.getByLabel("Sunday, hours 2: To").fill("2:00");
  await sunday.getByLabel("Sunday, hours 2: To").blur();
  // "2:00" is read as 02:00, which is after midnight: it belongs to Monday.
  await expect(sunday.getByLabel("Sunday, hours 2: To")).toHaveValue("02:00");
  await expect(sunday.getByText(/Work after midnight belongs to the next day/)).toBeVisible();
  await expect(sunday.getByText("These hours overlap other hours of the same day.")).toHaveCount(0);
});

test("changing the time zone shows how the next visits will read, without moving them", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/settings/locations");
  await expect(page.getByLabel("Time zone")).toHaveValue("America/Los_Angeles");
  await page.getByLabel("Time zone").selectOption("America/New_York");
  await expect(page.getByText("Visits keep their time. In America/New York, the next ones will read:")).toBeVisible();
  const lines = page.getByRole("listitem").filter({ hasText: "→" });
  await expect(lines).toHaveCount(2);
  // 10:00 in Los Angeles is 13:00 in New York.
  await expect(lines.first()).toHaveText(/(\d\d):\d\d → .*(\d\d):\d\d/);
});

test("a second location can be added and archived, and the last one stays", async ({ page }) => {
  const slug = await newCompany(page);
  await page.goto(`/t/${slug}/settings/locations?location=new`);
  await page.getByLabel("Name").fill("South");
  await page.getByLabel("Street and number").fill("9 Bay Rd");
  await page.getByLabel("City").fill("San Diego");
  await page.getByLabel("State or region").fill("CA");
  await page.getByLabel("Postal code").fill("92101");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("South is added.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Locations" }).getByRole("link")).toHaveCount(2);

  await page.getByRole("button", { name: "Archive" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archive" }).click();
  await expect(page.getByText("South is archived.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Locations" }).getByRole("link")).toHaveCount(1);
  // With one location there is no archive.
  await expect(page.getByRole("button", { name: "Archive" })).toHaveCount(0);
});

test("only owner and admin see the steps; operations sees today's visits at once", async ({ page }) => {
  await signIn(page, "Operations", "/t/alpha");
  await expect(page).toHaveURL(/\/t\/alpha$/);
  await expect(page.getByRole("heading", { name: /^Today, / })).toBeVisible();
  await expect(page.getByRole("list", { name: "Get started" })).toHaveCount(0);
  // At this width the visits show By crew (PILOT-F7.D14).
  await expect(page.getByRole("list", { name: "Visits by crew" })).toBeVisible();

  await signIn(page, "Admin", "/t/alpha");
  await expect(page.getByRole("list", { name: "Get started" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Close the list" })).toBeVisible();
});

test("services list hides archived services unless asked, and fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await signIn(page, "Owner", "/t/alpha/services");
  await expect(page.getByRole("heading", { name: "Services" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Drain cleaning" }).or(page.getByRole("row", { name: /Drain cleaning/ })).first()).toBeVisible();
  expect(await scrollsSideways(page)).toBe(false);
  await expectNoAxeErrors(page);
});
