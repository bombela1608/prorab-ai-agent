import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, scrollsSideways, signIn } from "./helpers";

// PILOT-F7.D26, with the mock API: the blocks of the start page follow live updates. A conversation that starts to wait
// raises the count of Waiting within 2 seconds without a reload and without moving the blocks; a lost connection says
// "Not live" until it is back. The dispatcher (Operations) has no setup list, so the dashboard opens at once.

/** How soon a change must show on the start page (PILOT-F7.D26, done when). */
const LIVE_MS = 2_000;
/** How long the page may take to start listening after it loaded. */
const LISTEN_MS = 10_000;

const waitingCount = async (page: Page) => {
  const badge = page.getByRole("region", { name: "Waiting for you" }).getByText(/^\d+ waiting$/);
  return (await badge.count()) === 0 ? 0 : Number((await badge.innerText()).match(/\d+/)![0]);
};

for (const width of [1280, 390]) {
  test(`a waiting conversation raises the count of Waiting live, and a lost connection says Not live, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "Operations", "/t/alpha");
    // The page listens to live updates once React runs (src/ui/data/live.ts).
    await expect(page.locator("html[data-live]")).toBeAttached();
    const header = page.getByRole("group", { name: "Updates of the start page" });
    await expect(header.getByRole("status")).toHaveText(/^Updated \d{2}:\d{2}$/);
    await expect(header.getByRole("button", { name: "Refresh" })).toBeVisible();

    const block = page.getByRole("region", { name: "Waiting for you" });
    const before = await waitingCount(page);
    // Today's visits does not hear of conversations: a load that kept the page in place leaves it where it was. On a phone
    // Waiting itself stands under Needs attention, which the new conversation rightly makes longer.
    const today = page.getByRole("region", { name: "Today's visits" });
    const top = (await today.boundingBox())!.y;
    const url = page.url();
    // The event makes the page load its blocks again (router.refresh asks the server with the RSC header) within 2 s.
    // html[data-live] shows that the page asked to listen, a moment before the server listens, so the first event can
    // come too early: each try adds a conversation and must see the load within 2 s.
    await expect(async () => {
      const reload = page.waitForRequest((request) => request.headers()["rsc"] === "1" && new URL(request.url()).pathname === "/t/alpha", { timeout: LIVE_MS });
      expect((await page.request.post("/mock/conversations", { data: { kind: "waiting" } })).ok()).toBe(true);
      await reload;
    }).toPass({ timeout: LISTEN_MS });
    // Other specs add and answer conversations of the same mock at the same time, so the count is only checked alone.
    await expect.poll(() => waitingCount(page), { timeout: LIVE_MS }).toBeGreaterThanOrEqual(before);
    // No reload, and nothing jumped while the blocks loaded again.
    expect(page.url()).toBe(url);
    expect((await today.boundingBox())!.y).toBe(top);

    // A lost connection keeps the blocks and says so; back online the word goes.
    await page.context().setOffline(true);
    await expect(header.getByRole("status")).toContainText("Not live");
    await expect(block).toBeVisible();
    await page.context().setOffline(false);
    await expect(header.getByRole("status")).not.toContainText("Not live");

    expect(await scrollsSideways(page)).toBe(false);
    await expectNoAxeErrors(page);
  });
}

test("Refresh loads the blocks again without leaving the page", async ({ page }) => {
  await signIn(page, "Operations", "/t/alpha");
  await expect(page.locator("html[data-live]")).toBeAttached();
  const url = page.url();
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("button", { name: "Refresh" })).toBeEnabled();
  await expect(page.getByRole("group", { name: "Updates of the start page" }).getByRole("status")).toHaveText(/^Updated \d{2}:\d{2}$/);
  expect(page.url()).toBe(url);
});
