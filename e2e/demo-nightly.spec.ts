import { expect, test } from "@playwright/test";
import { BUILD_MS, buildDemo, prepareDemo, startFromSignIn, TOUR_ORDER_SEARCH, visitor } from "./demo";

// PILOT-I6.1 (#588): the nightly switch to a new copy of the demo with a page open. Apart from e2e/demo.spec.ts, as it
// builds a whole copy (about 2.5 minutes on CI), so the split of the CI jobs (e2e/shard.ts) can run it on another runner
// than the rest of the demo. It prepares its own copy (e2e/demo.ts) and needs nothing from the other file.

test.beforeAll(prepareDemo);

test("the nightly switch to a new copy leaves an open page working with the data of the new copy", async ({ browser }) => {
  test.setTimeout(BUILD_MS);
  const page = await visitor(browser);
  await startFromSignIn(page, "owner");
  await page.goto(TOUR_ORDER_SEARCH);
  await page.getByRole("button", { name: "SO-512", exact: true }).click();
  await expect(page).toHaveURL(/\/t\/demo\/orders\/[^/]+$/);
  const before = page.url();

  buildDemo();

  // The open page goes on: its menu leads to the list of the new copy, whose order has a new id.
  await page.getByRole("link", { name: "Orders", exact: true }).first().click();
  await expect(page).toHaveURL(/\/t\/demo\/orders$/);
  await page.getByRole("searchbox", { name: "Search orders" }).fill("SO-512");
  await page.getByRole("button", { name: "SO-512", exact: true }).click();
  await expect(page).toHaveURL(/\/t\/demo\/orders\/[^/]+$/);
  expect(page.url()).not.toBe(before);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Demo" })).toBeVisible();
  await page.context().close();
});
