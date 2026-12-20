import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F7 D7 (#491): "Waiting for you" on the first screen, with the mock API. Its count is that of the Waiting view
// of the inbox. That it follows a new conversation live is in e2e/inbox.spec.ts, whose tests count the waiting
// conversations and so must not run beside a test that adds one.

const countOf = async (page: Page) => Number((await page.getByRole("region", { name: "Waiting for you" }).getByText(/^\d+ waiting$/).innerText()).replace(/\D/g, ""));

test("Waiting for you counts the Waiting list and opens a conversation", async ({ page }) => {
  await signIn(page, "Operations", "/t/alpha");
  const block = page.getByRole("region", { name: "Waiting for you" });
  await expect(block.getByRole("link", { name: "Open inbox" })).toHaveAttribute("href", "/t/alpha/inbox");
  const before = await countOf(page);
  // The number of the block is the number of the menu, which counts the Waiting view.
  await expect(page.getByRole("navigation", { name: "Main menu" }).getByText(`${before} waiting`)).toBeAttached();
  await expect(block.getByRole("listitem")).toHaveCount(Math.min(before, 5));
  await expect(block.getByRole("listitem").first()).toContainText(/waiting \d+/);
  await expectNoAxeErrors(page);

  const first = block.getByRole("listitem").first().getByRole("link");
  const href = await first.getAttribute("href");
  expect(href).toMatch(/^\/t\/alpha\/inbox\/[^/?]+$/);
  await first.click();
  await expect(page).toHaveURL(href!);
});
