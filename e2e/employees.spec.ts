import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, mockErrorOnce, signIn, signInWithPassword } from "./helpers";

// MVP-F1, done when 1: the employees page lists, searches, adds and edits with mock data.

const unique = (name: string) => `${name} ${Date.now().toString(36)}`;

test("lists employees by name and loads more on request", async ({ page }) => {
  await signIn(page);
  const rows = page.getByRole("table", { name: "Employees" }).getByRole("row");
  await expect(rows).toHaveCount(51);
  await expect(rows.nth(1)).toContainText("Alex Adams");
  await expect(page.getByRole("row", { name: /Dina Roy/ })).toContainText("Specialist");
  await expect(page.getByRole("row", { name: /Ivan Petrov/ })).toContainText("No login");
  await expect(page.getByRole("row", { name: /Lee Chan/ })).toContainText("Invited");
  await page.getByRole("button", { name: "Load more" }).click();
  // Other tests add employees to the same mock, so the second page has at least the 10 example rows.
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(61);
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
  await expectNoAxeErrors(page);
});

test("searches by name or position and keeps the search in the URL", async ({ page }) => {
  await signIn(page);
  // The page may hydrate after the frame that signIn waits for, and a value typed before that is lost; type again
  // until the address follows (failed twice on CI on 2026-12-19).
  await expect(async () => {
    await page.getByLabel("Search employees").fill("electri");
    await expect(page).toHaveURL(/search=electri/, { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.getByRole("row", { name: /Lee Chan/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Dina Roy/ })).toHaveCount(0);
  await expect(page.getByText("1 active")).toBeVisible();

  await page.getByLabel("Search employees").fill("nobody has this name");
  await expect(page.getByText("No employee matches")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).last().click();
  await expect(page).not.toHaveURL(/search=/);
  await expect(page.getByLabel("Search employees")).toHaveValue("");
  await expect(page.getByRole("row", { name: /Dina Roy/ })).toBeVisible();
});

test("adds an employee, with the checks of the form first", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Add employee" }).click();
  const drawer = page.getByRole("dialog", { name: "Add employee" });
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(drawer.getByText("Fill this in.")).toBeVisible();
  await expect(drawer.getByLabel("Full name")).toBeFocused();
  await expectNoAxeErrors(page);

  const name = unique("Zed Newman");
  await drawer.getByLabel("Full name").fill(name);
  await drawer.getByLabel("Position").fill("Roofer");
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").getByText(`${name} is added.`)).toBeVisible();
  await expect(drawer).toHaveCount(0);
  await page.getByLabel("Search employees").fill(name);
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("Roofer");
});

test("edits an employee, and the open employee is in the URL", async ({ page }) => {
  await signIn(page);
  const name = unique("Yara Edit");
  await page.getByRole("button", { name: "Add employee" }).click();
  await page.getByLabel("Full name").fill(name);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByLabel("Search employees").fill(name);
  await expect(page).toHaveURL(/search=/);
  await page.getByRole("button", { name }).first().click();
  await expect(page).toHaveURL(/search=.*employee=/);

  await page.reload();
  const drawer = page.getByRole("dialog", { name: `Edit ${name}` });
  await expect(drawer).toBeVisible();
  await drawer.getByLabel("Position").fill("Foreman");
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").getByText(`${name} is saved.`)).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("Foreman");
});

test("closing with unsaved changes asks first", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Add employee" }).click();
  await page.getByLabel("Full name").fill("Half typed");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Discard your changes?" })).toBeVisible();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a refused field is shown at the field", async ({ page }) => {
  await signIn(page);
  await mockErrorOnce(page, "VALIDATION/taken");
  await page.getByRole("button", { name: "Add employee" }).click();
  await page.getByLabel("Full name").fill(unique("Taken"));
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("This is already in use. Choose another one.")).toBeVisible();
  await expect(page.getByText("Check the marked fields.")).toBeVisible();
});

test("a change in the meantime shows both values and a choice", async ({ page, browser }) => {
  await signIn(page);
  const name = unique("Vera Both");
  await page.getByRole("button", { name: "Add employee" }).click();
  await page.getByLabel("Full name").fill(name);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByLabel("Search employees").fill(name);
  await expect(page).toHaveURL(/search=/);
  await page.getByRole("button", { name }).first().click();
  await expect(page).toHaveURL(/employee=/);
  const url = page.url();

  // Someone else saves first.
  const other = await browser.newPage();
  await signIn(other, "Admin", new URL(url).pathname + new URL(url).search);
  await other.getByLabel("Position").fill("Theirs");
  await other.getByRole("button", { name: "Save" }).click();
  await expect(other.getByRole("status").getByText(`${name} is saved.`)).toBeVisible();
  await other.close();

  await page.getByLabel("Position").fill("Mine");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("This was changed a minute ago")).toBeVisible();
  await expect(page.getByText("Yours: Mine · Now saved: Theirs")).toBeVisible();
  await page.getByRole("button", { name: "Keep mine" }).click();
  await expect(page.getByRole("status").getByText(`${name} is saved.`)).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("Mine");
});

test("without a connection the input stays and the same key is tried again", async ({ page }) => {
  await signIn(page);
  const keys: string[] = [];
  let failFirst = true;
  await page.route("**/t/*/graphql", async (route) => {
    if (!route.request().headers()["idempotency-key"]) return route.continue();
    keys.push(route.request().headers()["idempotency-key"]);
    if (failFirst) {
      failFirst = false;
      return route.abort("internetdisconnected");
    }
    return route.continue();
  });
  const name = unique("Olga Offline");
  await page.getByRole("button", { name: "Add employee" }).click();
  await page.getByLabel("Full name").fill(name);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("No connection. Your input is kept.")).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveValue(name);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("status").getByText(`${name} is added.`)).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
});

test("an ended session opens sign-in and keeps what was typed", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Add employee" }).click();
  await page.getByLabel("Full name").fill("Kept Over Sign In");
  // The session ends on the server; the next change answers UNAUTHENTICATED.
  await page.context().clearCookies();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/account\/sign-in\?next=.*employee%3Dnew/);
  await signInWithPassword(page);
  await expect(page.getByRole("dialog", { name: "Add employee" })).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveValue("Kept Over Sign In");
});

test("an unexpected error shows a reference number", async ({ page }) => {
  await signIn(page);
  await mockErrorOnce(page, "INTERNAL");
  await page.getByRole("button", { name: "Add employee" }).click();
  await page.getByLabel("Full name").fill(unique("Ref"));
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Something went wrong on our side.")).toBeVisible();
  await expect(page.getByText(/Reference: [0-9a-f-]{36}/)).toBeVisible();
});

test("a failed page load offers to try again with a reference", async ({ page }) => {
  await signIn(page);
  await page.setExtraHTTPHeaders({ "x-mock-error": "INTERNAL" });
  await page.goto("/t/alpha/team/employees");
  await expect(page.getByText("This page could not be loaded.")).toBeVisible();
  await expect(page.getByText(/Reference: [0-9a-f-]{36}/)).toBeVisible();
  await page.setExtraHTTPHeaders({});
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Employees", level: 1 })).toBeVisible();
});

test("a role without employee.manage sees the list without actions", async ({ page }) => {
  await signIn(page, "Operations");
  await expect(page.getByRole("row", { name: /Dina Roy/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add employee" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Dina Roy" })).toHaveCount(0);
});

test("a specialist sees only their own employee", async ({ page }) => {
  await signIn(page, "Specialist");
  const rows = page.getByRole("table", { name: "Employees" }).getByRole("row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText("Dina Roy");
});

test("an employee in the URL who is not in the list says so", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/team/employees?employee=01960000-0000-7000-8000-00000000dead");
  await expect(page.getByText("This no longer exists, or you have no access.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
