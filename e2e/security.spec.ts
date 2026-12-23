import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { REAL_URL } from "./ports";

// MVP-I5 (#50), with the production build: pages run only our own scripts, set by a Content-Security-Policy with a new
// nonce for each request, and still work, with photos that go to and come from the file store on another address. The
// company comes from e2e/setup/money-company.ts.

const REAL = REAL_URL;
/** The name of the session cookie, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const SESSION_COOKIE = "__Host-session";
/** Where the cookie belongs. Its prefix __Host- needs Secure and Path=/; Chromium refuses it with `url` on http. */
const HOST_COOKIE = { domain: new URL(REAL).hostname, path: "/", secure: true };
const PHONE = { width: 360, height: 740 };
/** A whole PNG of one pixel, so the browser can show it. */
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

type Setup = { slug: string; office: string; specialist: { cookie: string }; orders: Record<"cancelAfter", { id: string; visitId: string }> };
let setup: Setup;

test.beforeAll(() => {
  const output = execFileSync("npx", ["tsx", "e2e/setup/money-company.ts"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  setup = JSON.parse(output.trim().split("\n").at(-1)!) as Setup;
});

/** A page that records each refusal of the policy. Playwright's init scripts run before the page and are not refused. */
async function open(browser: Browser, cookie: string | null, phone = false): Promise<Page> {
  const context = await browser.newContext({ baseURL: REAL, ...(phone ? { viewport: PHONE } : {}) });
  if (cookie) await context.addCookies([{ name: SESSION_COOKIE, value: cookie, ...HOST_COOKIE }]);
  await context.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { violations: string[] }).violations = seen;
    document.addEventListener("securitypolicyviolation", (event) => seen.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  return context.newPage();
}

const violations = (page: Page) => page.evaluate(() => (window as unknown as { violations: string[] }).violations);

test("a page runs only the scripts with its nonce, and a script put into it does not run", async ({ browser }) => {
  const page = await open(browser, null);
  const response = await page.goto("/account/sign-in");
  const policy = response!.headers()["content-security-policy"];
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
  expect(nonce, "the policy has a nonce").toBeTruthy();
  expect(policy).not.toContain("unsafe-eval");
  expect(policy).toContain(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`);
  // Every script of the page carries the nonce of this answer.
  const scripts = await page.locator("script").evaluateAll((elements) => elements.map((element) => (element as HTMLScriptElement).nonce));
  expect(scripts.length).toBeGreaterThan(0);
  expect(new Set(scripts)).toEqual(new Set([nonce]));
  // The page works: its form takes input once React runs.
  await expect(page.getByRole("button", { name: /sign in/i }).first()).toBeEnabled();
  // A new request gets a new nonce.
  const again = (await page.request.get("/account/sign-in")).headers()["content-security-policy"];
  expect(again).not.toBe(policy);

  // Markup put into the page, as through a gap for cross-site scripting: its inline handler must not run.
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", `<img src="data:," onerror="window.injected = true" alt="">`));
  await expect.poll(() => violations(page)).toContainEqual(expect.stringMatching(/^script-src-attr/));
  expect(await page.evaluate(() => (window as unknown as { injected?: boolean }).injected)).toBeUndefined();
});

// The page for an unknown address must be made per request too: a page built in advance has scripts without the nonce,
// which 'strict-dynamic' refuses, and the page would not start.
test("the page for an unknown address runs its scripts with the nonce", async ({ browser }) => {
  const page = await open(browser, null);
  const response = await page.goto("/no/such/page");
  expect(response!.status()).toBe(404);
  const nonce = /'nonce-([^']+)'/.exec(response!.headers()["content-security-policy"])?.[1];
  const scripts = await page.locator("script").evaluateAll((elements) => elements.map((element) => (element as HTMLScriptElement).nonce));
  expect(scripts.length).toBeGreaterThan(0);
  expect(new Set(scripts)).toEqual(new Set([nonce]));
  // The scripts of Next.js ran: they start its router on the window.
  await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { next?: { router?: unknown } }).next?.router))).toBe(true);
  await expect(page.getByRole("link", { name: "Your companies" })).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test("with the policy a photo is added on the phone and shown to the office, and nothing is refused", async ({ browser }) => {
  test.setTimeout(60_000);
  const phone = await open(browser, setup.specialist.cookie, true);
  await phone.goto(`/t/${setup.slug}/work/${setup.orders.cancelAfter.visitId}`);
  await phone.getByRole("region", { name: "Notes and photos" }).getByLabel("Add photo").setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: PIXEL });
  await expect(phone.getByText("pixel.png was added.")).toBeVisible();
  // The service worker that keeps the work pages for use without a connection (MVP-F8) is registered under the policy.
  await expect.poll(() => phone.evaluate(async () => Boolean(await navigator.serviceWorker.getRegistration()))).toBe(true);
  expect(await violations(phone)).toEqual([]);

  const office = await open(browser, setup.office);
  for (const path of ["", "/calendar", "/orders", "/invoices", "/customers"]) {
    await office.goto(`/t/${setup.slug}${path}`);
    await expect(office.getByRole("heading", { level: 1 }).first()).toBeVisible();
  }
  // The inbox listens to live updates: React runs and the connection for them is allowed.
  await office.goto(`/t/${setup.slug}/inbox`);
  await expect(office.locator("html[data-live]")).toBeAttached();
  await office.goto(`/t/${setup.slug}/orders/${setup.orders.cancelAfter.id}`);
  await expect(office.getByRole("img", { name: "pixel.png" }).or(office.getByText("pixel.png")).first()).toBeVisible();
  expect(await violations(office)).toEqual([]);
});
