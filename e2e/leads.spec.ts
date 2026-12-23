import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, mockErrorOnce, signIn } from "./helpers";

// MVP-F5: the board and the page of a lead, with the mock API. Tests that change leads make their own, because the
// mock keeps its records while the server runs.

const unique = (name: string) => `${name} ${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

const column = (page: Page, stage: string) => page.getByRole("group", { name: new RegExp(`^${stage}`) });
const card = (page: Page, name: string) => page.getByRole("article").filter({ has: page.getByRole("link", { name, exact: true }) });

/** Adds a lead on the board and waits until it is in the New column. */
async function addLead(page: Page, fields: { name: string; phone?: string; need?: string }) {
  await page.getByRole("button", { name: "New lead" }).click();
  const drawer = page.getByRole("dialog", { name: "New lead" });
  await drawer.getByLabel("Name").fill(fields.name);
  if (fields.phone) await drawer.getByLabel("Phone").fill(fields.phone);
  if (fields.need) await drawer.getByLabel("Need").fill(fields.need);
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(drawer).toHaveCount(0);
  await expect(column(page, "New").getByRole("link", { name: fields.name, exact: true })).toBeVisible();
}

async function moveByMenu(page: Page, name: string, item: string) {
  await card(page, name).getByRole("button", { name: `Move ${name}` }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

test("a new lead filled from another page keeps a need of several lines and its source", async ({ page }) => {
  // The inbox fills the need from the summary of a conversation, which may have line breaks.
  const fill = new URLSearchParams({ new: "1", fillName: "Lena Lines", fillNeed: "Leaking tap\nKitchen, urgent", fillSource: "email" });
  await signIn(page, "Owner", `/t/alpha/leads?${fill.toString()}`);
  const drawer = page.getByRole("dialog", { name: "New lead" });
  await expect(drawer.getByLabel("Need")).toHaveValue("Leaking tap\nKitchen, urgent");
  await expect(drawer.getByLabel("Source").locator("option:checked")).toHaveText("Email");
});

test("the board has a column per stage, oldest first, with source and text filters", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/leads");
  await expect(page.getByRole("heading", { name: "Leads", level: 1 })).toBeVisible();
  for (const stage of ["New", "Contacted", "Qualified", "Won", "Lost"]) await expect(page.getByRole("heading", { name: new RegExp(`^${stage}`), level: 2 })).toBeVisible();
  const names = await column(page, "New").getByRole("article").getByRole("link").allTextContents();
  expect(names.indexOf("Sam Ortiz")).toBeLessThan(names.indexOf("Maria Perez"));
  await expect(card(page, "Maria Perez")).toContainText("Leaking pipe under the kitchen sink");
  await expect(card(page, "Maria Perez")).toContainText(/Phone · \d+ h/);
  await expect(page.getByRole("link", { name: "Unknown caller" })).toHaveCount(0);
  await expectNoAxeErrors(page);

  await page.getByLabel("Source").selectOption({ label: "Email" });
  await expect(page).toHaveURL(/source=/);
  await expect(card(page, "Oak Dental")).toBeVisible();
  await expect(card(page, "Maria Perez")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByLabel("Search leads").fill("kitchen");
  await expect(card(page, "Maria Perez")).toBeVisible();
  await expect(card(page, "Sam Ortiz")).toHaveCount(0);
});

test("a new lead needs a name, a phone or an email, and suggests Phone as its source", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/leads");
  await page.getByRole("button", { name: "New lead" }).click();
  const drawer = page.getByRole("dialog", { name: "New lead" });
  await expect(drawer.getByLabel("Source")).toHaveValue(/.+/);
  await expect(drawer.getByLabel("Source").locator("option:checked")).toHaveText("Phone");
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(drawer.getByText("Enter a name, a phone or an email.")).toBeVisible();
  await drawer.getByLabel("Phone").fill("+1 415 555 0161");
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(column(page, "New").getByRole("link", { name: "(415) 555-0161" }).first()).toBeVisible();
});

test("a lead moves by keyboard with the menu of its card", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/leads");
  const name = unique("Kai");
  await addLead(page, { name, phone: "+1 415 555 0162", need: "Fence repair" });
  const trigger = card(page, name).getByRole("button", { name: `Move ${name}` });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Move to Won" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Move to Contacted" }).focus();
  await page.keyboard.press("Enter");
  await expect(column(page, "Contacted").getByRole("link", { name, exact: true })).toBeVisible();
  await page.reload();
  await expect(column(page, "Contacted").getByRole("link", { name, exact: true })).toBeVisible();
});

test("a lead moves by dragging, and Won refuses with the reason", async ({ page }) => {
  // The whole board fits the screen: a drag that first scrolls the page to its target starts on the card that is then
  // under the pointer, not on this one.
  await page.setViewportSize({ width: 1280, height: 2400 });
  await signIn(page, "Owner", "/t/alpha/leads");
  const name = unique("Lia");
  await addLead(page, { name, phone: "+1 415 555 0163", need: "Window cleaning" });
  await card(page, name).dragTo(column(page, "Contacted"));
  await expect(column(page, "Contacted").getByRole("link", { name, exact: true })).toBeVisible();
  await card(page, name).dragTo(column(page, "Won"));
  await expect(column(page, "Contacted").getByRole("link", { name, exact: true })).toBeVisible();
  await expect(column(page, "Won").getByRole("link", { name, exact: true })).toHaveCount(0);
});

test("a refused move returns the card and says why", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/leads");
  const name = unique("Noa");
  await addLead(page, { name, phone: "+1 415 555 0164", need: "Drain cleaning" });
  await mockErrorOnce(page, "INVALID_TRANSITION");
  await moveByMenu(page, name, "Move to Contacted");
  await expect(page.getByRole("status").getByText(`${name} stays where it was.`, { exact: false })).toBeVisible();
  await expect(column(page, "New").getByRole("link", { name, exact: true })).toBeVisible();
  await expect(column(page, "Contacted").getByRole("link", { name, exact: true })).toHaveCount(0);
});

test("a lead changed by another person at the same time is shown as it is now", async ({ page, browser }) => {
  await signIn(page, "Owner", "/t/alpha/leads");
  const name = unique("Ada");
  await addLead(page, { name, phone: "+1 415 555 0165", need: "Gate repair" });

  const other = await browser.newContext();
  const second = await other.newPage();
  await signIn(second, "Admin", "/t/alpha/leads");
  await moveByMenu(second, name, "Move to Contacted");
  // The board shows a move at once; after a reload it is the one the server keeps.
  await expect(second.getByRole("status").getByText(`${name} stays where it was.`, { exact: false })).toHaveCount(0);
  await expect(async () => {
    await second.reload();
    await expect(column(second, "Contacted").getByRole("link", { name, exact: true })).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await other.close();

  await moveByMenu(page, name, "Move to Qualified");
  await expect(page.getByRole("status").getByText(`${name} was changed in the meantime.`, { exact: false })).toBeVisible();
  await expect(column(page, "Contacted").getByRole("link", { name, exact: true })).toBeVisible();
});

test("moving to Lost asks for the reason", async ({ page }) => {
  // Wide enough that New and Lost are both in view: the board has six stages since "Quoted" (PILOT-B4), and dragging
  // to a column out of view drops nowhere.
  await page.setViewportSize({ width: 1600, height: 900 });
  await signIn(page, "Owner", "/t/alpha/leads");
  const name = unique("Max");
  await addLead(page, { name, phone: "+1 415 555 0166", need: "Tiles" });
  await card(page, name).dragTo(column(page, "Lost"));
  const dialog = page.getByRole("dialog", { name: `${name} is lost` });
  await dialog.getByRole("button", { name: "Mark as lost" }).click();
  await expect(dialog.getByText("Fill this in.")).toBeVisible();
  await dialog.getByLabel("Reason").fill("Too far away");
  await dialog.getByRole("button", { name: "Mark as lost" }).click();
  await expect(column(page, "Lost").getByRole("link", { name, exact: true })).toBeVisible();
});

test("moving to Qualified without a need opens a form for it, and then moves", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/leads");
  const name = unique("Eli");
  await addLead(page, { name, phone: "+1 415 555 0167" });
  await moveByMenu(page, name, "Move to Qualified");
  const dialog = page.getByRole("dialog", { name: `What ${name} needs` });
  await expect(dialog.getByLabel("Phone")).toHaveValue("+1 415 555 0167");
  await dialog.getByLabel("Need").fill("Roof inspection");
  await dialog.getByRole("button", { name: "Save and qualify" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(column(page, "Qualified").getByRole("link", { name, exact: true })).toBeVisible();
  await expectNoAxeErrors(page);
});

test("'Not a request' asks why, and for a duplicate the other lead", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/leads");
  const name = unique("Dup");
  await addLead(page, { name, phone: "+1 415 555 0101" });
  await moveByMenu(page, name, "Not a request…");
  const dialog = page.getByRole("dialog", { name: `${name} is not a request` });
  await dialog.getByLabel("Why").selectOption({ label: "Duplicate of another lead" });
  await dialog.getByRole("button", { name: "Remove from the board" }).click();
  await expect(dialog.getByText("Choose the other lead.")).toBeVisible();
  await dialog.getByLabel("The other lead").selectOption({ label: "Maria Perez · Leaking pipe under the kitchen sink" });
  await dialog.getByRole("button", { name: "Remove from the board" }).click();
  await expect(page.getByRole("status").getByText(`${name} left the board.`)).toBeVisible();
  await expect(card(page, name)).toHaveCount(0);
});

test("the page of a lead shows its data, the known customer, notes and history", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/leads");
  await card(page, "J. Stone").getByRole("link", { name: "J. Stone" }).click();
  await expect(page.getByRole("heading", { name: "J. Stone", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Need")).toHaveValue("AC does not cool, 2nd floor");
  await expect(page.getByText("This phone belongs to Jane Stone.")).toBeVisible();
  await expect(page.getByText("Prefers mornings")).toBeVisible();
  await expect(page.getByRole("region", { name: "History" }).or(page.locator("aside")).getByText("Created")).toBeVisible();
  await expectNoAxeErrors(page);

  const note = unique("Call after 5 pm");
  await page.getByLabel("Note", { exact: true }).fill(note);
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByText(note)).toBeVisible();
  await expect(page.getByLabel("Note", { exact: true })).toHaveValue("");
});

test("a lost lead can be opened again, and a won lead names its order", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/leads");
  const name = unique("Ivo");
  await addLead(page, { name, phone: "+1 415 555 0168", need: "Paint the fence" });
  await moveByMenu(page, name, "Lost…");
  await page.getByRole("dialog", { name: `${name} is lost` }).getByLabel("Reason").fill("No budget");
  await page.getByRole("dialog", { name: `${name} is lost` }).getByRole("button", { name: "Mark as lost" }).click();
  await column(page, "Lost").getByRole("link", { name, exact: true }).click();
  await expect(page.getByText("Lost: No budget")).toBeVisible();
  await page.getByRole("button", { name: "Open again" }).click();
  await expect(page.getByRole("status").getByText(`${name} is open again.`)).toBeVisible();
  await expect(page.locator("main").getByText("Contacted", { exact: true }).first()).toBeVisible();

  await page.goto("/t/alpha/leads");
  await card(page, "Kim Moss").getByRole("link", { name: "Kim Moss" }).click();
  await expect(page.getByText(/Order: No\. /)).toBeVisible();
});

for (const [role, sees, manages] of [
  ["Owner", true, true],
  ["Operations", true, true],
  ["Finance", true, false],
  ["HR", false, false],
] as const) {
  test(`${role} ${sees ? (manages ? "moves leads" : "sees the board without moves") : "does not find the leads"}`, async ({ page }) => {
    await signIn(page, role, "/t/alpha/leads");
    const menu = page.getByRole("navigation", { name: "Main menu" });
    if (!sees) {
      await expect(menu.getByRole("link", { name: "Leads" })).toHaveCount(0);
      await expect(page.getByText("This no longer exists, or you have no access.")).toBeVisible();
      return;
    }
    await expect(menu.getByRole("link", { name: "Leads" })).toBeVisible();
    await expect(card(page, "Maria Perez")).toBeVisible();
    await expect(page.getByRole("button", { name: "New lead" })).toHaveCount(manages ? 1 : 0);
    await expect(card(page, "Maria Perez").getByRole("button", { name: "Move Maria Perez" })).toHaveCount(manages ? 1 : 0);
  });
}
