import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { reactStarted } from "./helpers";

// What the demo specs share: e2e/demo.spec.ts and e2e/demo-nightly.spec.ts. Each file prepares the demo copy itself in
// its beforeAll, so neither depends on the other or on their order.

/** A build of the demo copy with its year of data takes 1 to 4 minutes, longer on a busy computer. */
export const BUILD_MS = 480_000;
const PHONE = { width: 390, height: 844 };
/** The orders found by the number of the order of the tour, SO-512 (SEARCH_PARAM of the orders list). */
export const TOUR_ORDER_SEARCH = "/t/demo/orders?search=SO-512";

export type Role = "owner" | "specialist";
export const ROLE_BUTTONS: Record<Role, string> = { owner: "Look as the owner", specialist: "Look as the specialist" };

/** Builds a new copy of the demo company and gives it the address `demo`, as the release and each night do. */
export function buildDemo() {
  execFileSync("npm", ["run", "demo:build"], { stdio: ["ignore", "ignore", "inherit"], timeout: BUILD_MS });
}

/**
 * The demo copy for the tests of a file: a new build, unless E2E_DEMO_BUILT says that one was built for this run
 * before the tests started. It is the time the step `npm run demo:build` of the job e2e-integration started (ci.yml).
 * Then the copy is checked instead: a missing copy, or one that took the address before that time, fails the file at
 * once (e2e/setup/check-demo-copy.ts), so no test runs against it. Every copy is whole, and the tests change nothing
 * in it, so one built for the run serves every file. The release gate does not set it and builds as before. Then the
 * starts of the demo from this address are forgotten.
 */
export function prepareDemo() {
  test.setTimeout(BUILD_MS);
  const built = process.env.E2E_DEMO_BUILT;
  if (built) {
    try {
      execFileSync("npx", ["tsx", "e2e/setup/check-demo-copy.ts", built], { stdio: ["ignore", "ignore", "inherit"] });
    } catch {
      throw new Error("E2E_DEMO_BUILT is set, but the demo copy is missing or stale: see the line above. No demo test runs against it.");
    }
  } else buildDemo();
  // About a dozen starts in a file, and each run locally comes from the same address as the last.
  execFileSync("npx", ["tsx", "e2e/setup/forget-demo-starts.ts"], { stdio: ["ignore", "ignore", "inherit"] });
}

/** A browser of its own, so each visitor has a session of their own. */
export async function visitor(browser: Browser, phone = false): Promise<Page> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, ...(phone ? { viewport: PHONE } : {}) });
  return context.newPage();
}

/** Opens the demo as a visitor does: from sign-in, through "Try the demo", to the first page of the role. The tour of the
 * role starts there (PILOT-F11); it is ended unless the test is about it, so its box covers nothing. */
export async function startFromSignIn(page: Page, role: Role, keepTour = false) {
  await page.goto("/account/sign-in");
  await page.getByRole("link", { name: "Try the demo" }).click();
  await expect(page).toHaveURL(/\/demo$/);
  await reactStarted(page);
  await page.getByRole("button", { name: ROLE_BUTTONS[role] }).click();
  await page.waitForURL(role === "owner" ? /\/t\/demo$/ : /\/t\/demo\/work$/);
  await expect(page.getByRole("region", { name: "Demo" })).toContainText("Demo of an invented company. Changes are switched off.");
  if (!keepTour) {
    await page.getByRole("dialog").getByRole("button", { name: "End tour" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
}
