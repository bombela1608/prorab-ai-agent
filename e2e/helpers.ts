import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** Signs in to the mock with a role, as /mock/sign-in does. Needs MOCK_API=1. */
export async function signIn(page: Page, role = "Owner", next = "/t/alpha/team/employees", locations?: string) {
  // Sends the form of /mock/sign-in without the page: React sets the select back to its default when it starts, so a
  // role chosen before that was lost under a slow dev server, and the test went on as the owner.
  // `locations`, names separated by commas, limits the member to those locations of alpha.
  const answer = await page.request.post("/mock/session", { form: { role, next, ...(locations ? { locations } : {}) }, maxRedirects: 0 });
  expect(answer.status()).toBe(303);
  await page.goto(answer.headers().location);
  await reactStarted(page);
}

/** The example login of the mock, as in src/mocks/fixtures.ts and src/mocks/auth.ts. */
/**
 * Waits until React runs in the page: before that, it does not react to the keyboard. That is when the network is
 * quiet, or, on a page with live updates, which keeps a connection open, when it starts to listen (src/ui/data/live.ts).
 */
export async function reactStarted(page: Page) {
  await Promise.race([page.waitForLoadState("networkidle"), page.locator("html[data-live]").waitFor({ state: "attached" })]);
}

/** Fills the address of a new company, which its first location gets (owner's decision on #234). */
export async function fillCompanyAddress(page: Page) {
  await page.getByLabel("Street and number").fill("1 Pine St");
  await page.getByLabel("City").fill("Boston");
  await page.getByLabel("State or region").fill("MA");
  await page.getByLabel("Postal code").fill("02101");
}

export const DANA = { email: "dana@alpha.example", password: "alpha-example-password" };

/** Fills the sign-in form that is open and sends it. */
export async function signInWithPassword(page: Page, email = DANA.email, password = DANA.password) {
  // Pressed before React has started, the form would be sent by the browser itself (issue #16).
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** How much of the HTML of a failing node an axe error shows. */
const AXE_HTML_CHARS = 120;
/** How long axe waits for the title of a page that is still being navigated to. */
const TITLE_WAIT_MS = 10_000;

/** Fails on any WCAG 2.2 AA problem that axe finds. */
export async function expectNoAxeErrors(page: Page) {
  // During a navigation Next replaces the title, and axe in that moment sees none (#93; setup.spec failed so on CI). A
  // page that really has no title still fails below, after the wait.
  await expect.poll(() => page.title(), { timeout: TITLE_WAIT_MS }).not.toBe("").catch(() => undefined);
  // axe measures targets where they are now. After a step that scrolled the page, such as a click on a card low on a
  // long board, a link or button can sit under the sticky header, and target-size calls it obscured (#191). At the top
  // nothing is under the header, so the result no longer depends on what earlier steps or tests did. The test then
  // goes on where it was.
  const scrolled = await page.evaluate(() => {
    const at = { x: window.scrollX, y: window.scrollY };
    window.scrollTo(0, 0);
    return at;
  });
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  await page.evaluate(({ x, y }) => window.scrollTo(x, y), scrolled);
  // The target says where; the start of the HTML says what, which a failure in CI needs without a trace.
  // The reason axe gives says why, which a rule such as target-size needs: the node alone does not tell (#191).
  const why = (summary: string | undefined) => (summary ?? "").split("\n").slice(1).join(" ").trim();
  expect(
    results.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => `${node.target.join(" ")} ${node.html.slice(0, AXE_HTML_CHARS)} — ${why(node.failureSummary)}`).join(", ")}`),
  ).toEqual([]);
}

/** Adds the header that asks the mock for an error to the next change of the browser. A change carries an Idempotency-Key. */
export async function mockErrorOnce(page: Page, value: string) {
  let used = false;
  await page.route("**/t/*/graphql", async (route) => {
    if (used || route.request().method() !== "POST" || !route.request().headers()["idempotency-key"]) return route.continue();
    used = true;
    await route.continue({ headers: { ...route.request().headers(), "x-mock-error": value } });
  });
}

/** True if the page scrolls sideways, which content must not do from 320 px. */
export async function scrollsSideways(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
}

/** What POST /mock/records answers for each kind of record (src/mocks/fresh.ts). */
interface FreshRecords {
  order: { id: string; number: string; visitId: string | null };
  invoice: { id: string; number: string | null; orderId: string; orderNumber: string; paymentId: string | null };
  notification: { id: string };
}

/**
 * Makes a record in alpha that only this test changes, so a retry or a test running at the same time finds the seed
 * records as they were. The fields are those of src/mocks/fresh.ts.
 */
export async function freshRecord<Kind extends keyof FreshRecords>(page: Page, kind: Kind, fields: Record<string, unknown> = {}): Promise<FreshRecords[Kind]> {
  const answer = await page.request.post("/mock/records", { data: { kind, ...fields } });
  expect(answer.ok(), await answer.text()).toBe(true);
  return (await answer.json()) as FreshRecords[Kind];
}

/**
 * The toasts (src/ui/toast.tsx), the status with aria-live. Not any status of the page: while the dev server compiles,
 * its indicator is a status too ("Compiling...", no aria-live), and getByRole("status") found two (#685, #573).
 */
export const toasts = (scope: Page) => scope.getByRole("status").and(scope.locator("[aria-live]"));
