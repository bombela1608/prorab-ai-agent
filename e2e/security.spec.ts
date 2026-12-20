import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type Page } from "@playwright/test";

// C-13 of the security review, with the production build: pages run only scripts with the nonce of their request
// (src/proxy.ts), and still work. The company comes from e2e/setup/roles-company.ts.

const REAL = "http://localhost:3001";
/** The name of the session cookie, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const SESSION_COOKIE = "__Host-session";
/** Where the cookie belongs. Its prefix __Host- needs Secure and Path=/; Chromium refuses it with `url` on http. */
const HOST_COOKIE = { domain: new URL(REAL).hostname, path: "/", secure: true };

let setup: { slug: string; roles: { Owner: { cookie: string } } };

test.beforeAll(() => {
  const output = execFileSync("npx", ["tsx", "e2e/setup/roles-company.ts"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  setup = JSON.parse(output.trim().split("\n").at(-1)!) as typeof setup;
});

/** A page that records each refusal of the policy. Init scripts of Playwright run before the page and are not refused. */
async function open(browser: Browser, cookie?: string): Promise<Page> {
  const context = await browser.newContext({ baseURL: REAL });
  if (cookie) await context.addCookies([{ name: SESSION_COOKIE, value: cookie, ...HOST_COOKIE }]);
  await context.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { violations: string[] }).violations = seen;
    document.addEventListener("securitypolicyviolation", (event) => seen.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  return context.newPage();
}

const violations = (page: Page) => page.evaluate(() => (window as unknown as { violations: string[] }).violations);

test("a page runs only the scripts with its nonce, and markup put into it runs nothing", async ({ browser }) => {
  const page = await open(browser);
  const response = await page.goto("/account/sign-in");
  const policy = response!.headers()["content-security-policy"];
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
  expect(nonce, "the policy has a nonce").toBeTruthy();
  expect(policy).not.toMatch(/script-src [^;]*'unsafe-(inline|eval)'/);
  const scripts = await page.locator("script").evaluateAll((elements) => elements.map((element) => (element as HTMLScriptElement).nonce));
  expect(scripts.length).toBeGreaterThan(0);
  expect(new Set(scripts)).toEqual(new Set([nonce]));
  const again = (await page.request.get("/account/sign-in")).headers()["content-security-policy"];
  expect(again).not.toBe(policy);

  // Markup put into the page, as through a gap for cross-site scripting: its inline handler must not run.
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", `<img src="data:," onerror="window.injected = true" alt="">`));
  await expect.poll(() => violations(page)).toContainEqual(expect.stringMatching(/^script-src-attr/));
  expect(await page.evaluate(() => (window as unknown as { injected?: boolean }).injected)).toBeUndefined();
});

test("the pages of a company run under the policy, and the browser refuses nothing", async ({ browser }) => {
  const page = await open(browser, setup.roles.Owner.cookie);
  await page.goto(`/t/${setup.slug}/inbox`);
  // React runs: the page listens to live updates (src/ui/data/live.ts).
  await expect(page.locator("html[data-live]")).toBeAttached();
  for (const path of ["/calendar", "/orders", "/customers", "/invoices", "/work"]) {
    await page.goto(`/t/${setup.slug}${path}`);
    await expect(page.getByRole("heading", { level: 1 }).first(), path).toBeVisible();
  }
  expect(await violations(page)).toEqual([]);
});
