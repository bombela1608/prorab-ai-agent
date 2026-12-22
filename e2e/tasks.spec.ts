import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F9, part tasks: the page /tasks and the tasks of a record, with the mock API (MOCK_API=1). The example tasks of
// alpha are in src/mocks/tasks.ts. Tests that finish a task make their own, so the examples stay for the others.

const table = (page: Page) => page.getByRole("table", { name: "Tasks" });
const row = (page: Page, title: string) => table(page).getByRole("row", { name: new RegExp(title) });

/** Makes a task from the open form "New task". */
async function addTask(page: Page, title: string, options: { for?: string; due?: string } = {}) {
  await page.getByRole("button", { name: "New task" }).click();
  const form = page.getByRole("dialog", { name: "New task" });
  await form.getByLabel(/^Task/).fill(title);
  if (options.for) await form.getByLabel(/^For/).selectOption({ label: options.for });
  if (options.due) await form.getByLabel(/^Due/).fill(options.due);
  await form.getByRole("button", { name: "Add task" }).click();
  await expect(form).toBeHidden();
}

test("Mine shows late tasks on top, and finishing can be undone for 5 seconds", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha");
  await page.getByRole("navigation", { name: "Main menu" }).getByRole("link", { name: "Tasks" }).click();
  await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
  const first = table(page).getByRole("row").nth(1);
  await expect(first).toContainText("Decide about the late cancelling");
  await expect(first).toContainText("late");
  await expect(row(page, "Give back \\$50\\.00")).toHaveCount(0);
  await expectNoAxeErrors(page);

  const title = `Sweep the van ${Date.now()}`;
  await addTask(page, title);
  await expect(row(page, title)).toContainText("Dana");

  await page.getByRole("button", { name: `Mark done: ${title}` }).click();
  await expect(row(page, title)).toHaveCount(0);
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(row(page, title)).toBeVisible();

  await page.getByRole("button", { name: `Mark done: ${title}` }).click();
  await expect(page.getByRole("status")).toContainText(`Finished: ${title}`);
  // The finish is sent when the undo time is over.
  await expect(page.getByRole("status")).not.toContainText(`Finished: ${title}`, { timeout: 10_000 });
  await page.getByRole("navigation", { name: "Views of tasks" }).getByRole("link", { name: "Done" }).click();
  await expect(row(page, title)).toBeVisible();
  await page.getByRole("button", { name: `Open again: ${title}` }).click();
  await expect(row(page, title)).toHaveCount(0);
  await page.getByRole("navigation", { name: "Views of tasks" }).getByRole("link", { name: "Mine" }).click();
  await expect(row(page, title)).toBeVisible();
});

test("an order shows its open tasks and gets a new one for a colleague with a due time", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/orders?view=all");
  await page.getByRole("button", { name: "SO-4", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Order SO-4", level: 1 })).toBeVisible();
  const title = `Bring the ladder ${Date.now()}`;
  await addTask(page, title, { for: "Rita Gomez", due: "2030-01-15T09:30" });
  await expect(row(page, title)).toContainText("Rita Gomez");
  await expect(row(page, title)).toContainText("January 15, 2030, 09:30");
  await expectNoAxeErrors(page);

  await page.goto("/t/alpha/tasks?view=all");
  await expect(row(page, title)).toContainText("SO-4");
  await row(page, title).getByRole("link", { name: "SO-4" }).click();
  await expect(page.getByRole("heading", { name: "Order SO-4", level: 1 })).toBeVisible();
});

test("a specialist is not asked whom a task is for: it is their own", async ({ page }) => {
  await signIn(page, "Specialist", "/t/alpha/tasks");
  await page.getByRole("button", { name: "New task" }).click();
  const form = page.getByRole("dialog", { name: "New task" });
  await expect(form.getByText("The task is for you.")).toBeVisible();
  await expect(form.getByLabel(/^For/)).toHaveCount(0);
  await form.getByRole("button", { name: "Cancel" }).click();
  const title = `Check the pipe ${Date.now()}`;
  await addTask(page, title);
  await expect(row(page, title)).toBeVisible();
  await expect(row(page, "Decide about the late cancelling")).toHaveCount(0);
});

// PILOT-F7.D18: the block Follow up of the first screen lists open leads without activity for 3 days; "Add task" opens
// the form of a new task on the lead. #562: the badge counts the leads of the list that "See all" opens and the late
// tasks, and a new task on a lead takes it out of the block.
for (const [width, viewport] of Object.entries({ wide: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } })) {
  test(`at ${width} "Add task" of Follow up opens the form of a new task on the lead, which then leaves the block`, async ({ page }) => {
    await page.setViewportSize(viewport);
    // Operations starts on the dashboard; the owner of alpha still has the list of the setup.
    await signIn(page, "Operations", "/t/alpha");
    const block = page.getByRole("region", { name: "Follow up" });
    const badge = block.getByText(/^\d+ to follow up$/);
    await expect(badge).toBeVisible();
    const count = async () => Number((await badge.textContent())!.split(" ")[0]);
    const before = await count();
    const leadRows = block.getByRole("listitem").filter({ hasText: /without contact/ });
    const lateRows = block.getByRole("listitem").filter({ hasText: /late$/ });
    const names = (await leadRows.getByRole("link").filter({ hasNotText: /^Add task/ }).locator("span:first-child").allTextContents()).map((name) => name.trim());
    expect(names.length).toBeGreaterThan(0);
    const late = await lateRows.count();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
    await expectNoAxeErrors(page);

    // The list of these leads holds as many as the badge counts besides the late tasks, the oldest activity first.
    await page.goto("/t/alpha/leads?view=list&stale=1");
    await expect(page.getByText("Open leads without contact for 3 days or more")).toBeVisible();
    const listed = page.getByRole("main").locator('a[href^="/t/alpha/leads/"]').filter({ visible: true });
    await expect(listed).toHaveCount(before - late);
    expect((await listed.allTextContents()).map((name) => name.trim()).slice(0, names.length)).toEqual(names);

    await page.goto("/t/alpha");
    await block.getByRole("link", { name: /^Add task/ }).first().click();
    await expect(page).toHaveURL(/\/t\/alpha\/leads\/[^/?]+\?task=new$/);
    const form = page.getByRole("dialog", { name: "New task" });
    await expect(form).toBeVisible();
    await form.getByLabel(/^Task/).fill(`Call back ${Date.now()}`);
    await form.getByRole("button", { name: "Add task" }).click();
    await expect(form).toBeHidden();

    await page.goto("/t/alpha");
    if (before > 1) await expect(badge).toHaveText(`${before - 1} to follow up`);
    else await expect(block.getByText("No one is waiting for a follow-up")).toBeVisible();
    await expect(leadRows.filter({ hasText: names[0] })).toHaveCount(0);
  });
}
