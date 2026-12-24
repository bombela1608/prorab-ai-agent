import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, scrollsSideways, signIn } from "./helpers";

// PILOT-F8.2: skills at the employee and at the service, and where a service is done, with the mock API. The skills of
// alpha are in src/mocks/skills.ts: Dina Roy has Gas fitting and Plumbing, AC repair needs Electrical and Heavy lifting.

const unique = (name: string) => `${name} ${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const EMPLOYEES = "/t/alpha/team/employees";
const SERVICES = "/t/alpha/services";

async function addEmployee(page: Page, name: string) {
  await page.getByRole("button", { name: "Add employee" }).click();
  await page.getByRole("dialog").getByLabel("Full name").fill(name);
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByLabel("Search employees").fill(name);
  await expect(page).toHaveURL(/search=/);
}

test("an employee gets skills that exist and a new one, and the list shows them", async ({ page }) => {
  await signIn(page, "Owner", EMPLOYEES);
  await expect(page.getByRole("row", { name: /Dina Roy/ })).toContainText("Gas fitting, Plumbing");

  const name = unique("Kai Skill");
  const skill = unique("Roofing");
  await addEmployee(page, name);
  await page.getByRole("button", { name }).first().click();
  const drawer = page.getByRole("dialog", { name: `Edit ${name}` });
  await drawer.getByLabel("Plumbing").check();
  await drawer.getByLabel("New skill").fill("plumbing");
  await drawer.getByRole("button", { name: "Add skill" }).click();
  await expect(drawer.getByText("This is already in use. Choose another one.")).toBeVisible();
  // Enter adds the skill and leaves the employee unsaved.
  await drawer.getByLabel("New skill").fill(skill);
  await drawer.getByLabel("New skill").press("Enter");
  await expect(drawer.getByLabel(skill)).toBeChecked();
  await expectNoAxeErrors(page);
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").getByText(`${name} is saved.`)).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText(`Plumbing, ${skill}`);

  await page.getByRole("button", { name }).first().click();
  await drawer.getByLabel("Plumbing").uncheck();
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: new RegExp(name) })).not.toContainText("Plumbing");
});

test("HR chooses skills but does not create them", async ({ page }) => {
  await signIn(page, "HR", EMPLOYEES);
  const name = unique("Noor Skill");
  await addEmployee(page, name);
  await page.getByRole("button", { name }).first().click();
  const drawer = page.getByRole("dialog", { name: `Edit ${name}` });
  await expect(drawer.getByLabel("New skill")).toHaveCount(0);
  await drawer.getByLabel("Electrical").check();
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("Electrical");
});

test("a service says where it is done and which skills it needs, for how many people", async ({ page }) => {
  await signIn(page, "Owner", `${SERVICES}/new`);
  const name = unique("Gas check");
  const skill = unique("Gas safety");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Price").fill("90");
  await expect(page.getByLabel("Where the work is done")).toHaveValue("CUSTOMER");
  await page.getByLabel("Where the work is done").selectOption({ label: "At our location" });
  await page.getByLabel("Gas fitting").check();
  await page.getByLabel("People with Gas fitting").fill("0");
  await page.getByLabel("New skill").fill(skill);
  await page.getByRole("button", { name: "Add skill" }).click();
  await expect(page.getByLabel(skill, { exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("group", { name: /Skills needed/ }).getByText("Enter a whole number of people, at least 1.")).toBeVisible();
  await expectNoAxeErrors(page);
  await page.getByLabel("People with Gas fitting").fill("2");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").getByText(`${name} is added.`)).toBeVisible();

  // The search reloads the list through the URL; a click before that lands is lost when the list is replaced.
  await page.getByLabel("Search services").fill(name);
  await expect(page).toHaveURL(/search=/);
  await page.getByRole("table", { name: "Services" }).getByRole("button", { name }).click();
  await expect(page).toHaveURL(/\/services\/(?!new)[^/?]+(\?|$)/);
  await expect(page.getByLabel("Where the work is done")).toHaveValue("LOCATION");
  await expect(page.getByLabel("People with Gas fitting")).toHaveValue("2");
  await expect(page.getByLabel(skill, { exact: true })).toBeChecked();
  await expect(page.getByLabel("Plumbing")).not.toBeChecked();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the skills of an employee and of a service fit the screen", async ({ page }) => {
    await signIn(page, "Owner", EMPLOYEES);
    await page.getByRole("button", { name: "Dina Roy" }).first().click();
    const drawer = page.getByRole("dialog", { name: "Edit Dina Roy" });
    await expect(drawer.getByLabel("Gas fitting")).toBeChecked();
    await expect(drawer.getByLabel("Electrical")).not.toBeChecked();
    await expectNoAxeErrors(page);

    await page.goto(`${SERVICES}`);
    await page.getByRole("button", { name: "AC repair" }).first().click();
    await expect(page.getByLabel("People with Electrical")).toHaveValue("1");
    await expect(page.getByLabel("People with Heavy lifting")).toHaveValue("1");
    expect(await scrollsSideways(page)).toBe(false);
    await expectNoAxeErrors(page);
  });
});
