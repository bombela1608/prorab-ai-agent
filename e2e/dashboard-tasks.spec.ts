import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F7 D4 (#488): "My tasks" on the first screen, with the mock API. The dispatcher (Operations) adds a late task
// through "Add a task", sees it on top with the word "Late", and finishes it with the checkbox and the undo of /tasks.

test("My tasks shows a late task on top, and its checkbox finishes it with 5 seconds to undo", async ({ page }) => {
  await signIn(page, "Operations", "/t/alpha");
  const block = page.getByRole("region", { name: "My tasks" });
  await expect(block).toBeVisible();
  await expect(block.getByRole("link", { name: "See all" })).toHaveAttribute("href", "/t/alpha/tasks");

  // "Add a task" is in the empty state; with tasks it is on /tasks, which opens with the form of a new task.
  await page.goto("/t/alpha/tasks?task=new");
  const title = `Call the supplier ${Date.now()}`;
  const form = page.getByRole("dialog", { name: "New task" });
  await form.getByLabel(/^Task/).fill(title);
  // Due long ago, so it is the late task due longest ago, on top of the block.
  await form.getByLabel(/^Due/).fill("2020-01-15T09:30");
  await form.getByRole("button", { name: "Add task" }).click();
  await expect(form).toBeHidden();

  await page.goto("/t/alpha");
  const first = block.getByRole("listitem").first();
  await expect(first).toContainText(title);
  await expect(first).toContainText("Late · January 15, 2020, 09:30");
  await expect(block.getByText(/^\d+ late$/)).toBeVisible();
  await expectNoAxeErrors(page);

  const done = block.getByRole("checkbox", { name: `Mark done: ${title}` });
  await done.click();
  await expect(block.getByText(title)).toHaveCount(0);
  // Other messages, such as one of the bell about a waiting conversation, can show at the same time.
  const finished = page.getByRole("status").filter({ hasText: `Finished: ${title}` });
  await finished.getByRole("button", { name: "Undo" }).click();
  await expect(block.getByText(title)).toBeVisible();

  await block.getByRole("checkbox", { name: `Mark done: ${title}` }).click();
  await expect(finished).toBeVisible();
  // The finish is sent when the undo time is over; then it stays finished after a reload.
  await expect(finished).toHaveCount(0, { timeout: 10_000 });
  await page.reload();
  await expect(block).toBeVisible();
  await expect(block.getByText(title)).toHaveCount(0);
});
