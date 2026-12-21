import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, scrollsSideways, signIn } from "./helpers";

// PILOT-F7 D1 (#485): the first screen is a grid of blocks. On a wide screen the cards fill the first row, and
// "Needs attention" stands right of "Today's visits"; on a phone everything is one column in the order of the story. The
// dispatcher (Operations) has report.read and no setup list, so the dashboard opens at once.

const WIDE = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

async function openDashboard(page: Page) {
  await signIn(page, "Operations", "/t/alpha");
  await expect(page.getByRole("heading", { level: 1, name: /^Today, / })).toBeVisible();
}

/** The box of a block, found by its heading. */
async function boxOf(page: Page, name: string) {
  const box = await page.getByRole("region", { name }).boundingBox();
  expect(box, `the block "${name}" is shown`).not.toBeNull();
  return box!;
}

test("at 1280 the cards fill row 1, and Needs attention stands right of Today's visits", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await openDashboard(page);
  const cards = await boxOf(page, "This month");
  const attention = await boxOf(page, "Needs attention");
  const today = await boxOf(page, "Today's visits");
  expect(attention.y).toBeGreaterThan(cards.y + cards.height - 1);
  expect(today.y).toBeGreaterThan(cards.y + cards.height - 1);
  // Needs attention takes 4 of 12 columns on the right; Today's visits 8 on the left, in the gap that the revenue block
  // (not built yet) leaves.
  expect(attention.x).toBeGreaterThan(cards.x + cards.width / 2);
  expect(today.x).toBeLessThan(attention.x);
  expect(today.width).toBeGreaterThan(attention.width * 1.5);
  // My tasks (#488) is below Needs attention, in the same right column.
  const tasks = await boxOf(page, "My tasks");
  expect(tasks.y).toBeGreaterThan(attention.y + attention.height - 1);
  expect(Math.abs(tasks.x - attention.x)).toBeLessThan(2);
  // Waiting for you (#491) is a third of a later row.
  const waiting = await boxOf(page, "Waiting for you");
  expect(waiting.y).toBeGreaterThan(today.y);
  expect(Math.abs(waiting.width - attention.width)).toBeLessThan(2);
  await expect(page.getByRole("link", { name: "New order" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open calendar" })).toBeVisible();
  expect(await scrollsSideways(page)).toBe(false);
  await expectNoAxeErrors(page);
});

test("at 390 the blocks are one column: the cards, Today's visits, Needs attention, My tasks, then Waiting for you", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openDashboard(page);
  const cards = await boxOf(page, "This month");
  const today = await boxOf(page, "Today's visits");
  const attention = await boxOf(page, "Needs attention");
  expect(today.y).toBeGreaterThan(cards.y);
  expect(attention.y).toBeGreaterThan(today.y);
  const tasks = await boxOf(page, "My tasks");
  expect(tasks.y).toBeGreaterThan(attention.y);
  const waiting = await boxOf(page, "Waiting for you");
  expect(waiting.y).toBeGreaterThan(tasks.y);
  for (const block of [cards, today, attention, tasks, waiting]) expect(block.width).toBeGreaterThan(PHONE.width / 2);
  expect(await scrollsSideways(page)).toBe(false);
  await expectNoAxeErrors(page);
});

// PILOT-F7 D11 (#495): "To approve" shows the example quote that waits, by the owner, to the dispatcher (quote.approve);
// under Needs attention in the right column at 1280, and right after Needs attention on the phone. A row opens its quote.
const APPROVALS_LINK = /^\/t\/alpha\/quotes\/[0-9a-f-]+$/;

async function approvalsBlock(page: Page) {
  const block = page.getByRole("region", { name: "To approve" });
  const row = block.getByRole("listitem").first();
  await expect(row).toContainText("Q-");
  await expect(row).toContainText("No discount");
  await expect(row.getByRole("link")).toHaveAttribute("href", APPROVALS_LINK);
  await expect(block.getByRole("link", { name: "All quotes to approve" })).toHaveAttribute("href", "/t/alpha/quotes?view=toApprove");
  return block;
}

test("at 1280 To approve stands under Needs attention, in the same column", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await openDashboard(page);
  await approvalsBlock(page);
  const attention = await boxOf(page, "Needs attention");
  const approvals = await boxOf(page, "To approve");
  expect(approvals.y).toBeGreaterThan(attention.y + attention.height - 1);
  expect(Math.abs(approvals.x - attention.x)).toBeLessThan(2);
  expect(Math.abs(approvals.width - attention.width)).toBeLessThan(2);
  expect(await scrollsSideways(page)).toBe(false);
  await expectNoAxeErrors(page);
});

test("at 390 To approve comes right after Needs attention, full width", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openDashboard(page);
  await approvalsBlock(page);
  const attention = await boxOf(page, "Needs attention");
  const approvals = await boxOf(page, "To approve");
  const tasks = await boxOf(page, "My tasks");
  expect(approvals.y).toBeGreaterThan(attention.y);
  expect(tasks.y).toBeGreaterThan(approvals.y);
  expect(approvals.width).toBeGreaterThan(PHONE.width / 2);
  expect(await scrollsSideways(page)).toBe(false);
  await expectNoAxeErrors(page);
});
