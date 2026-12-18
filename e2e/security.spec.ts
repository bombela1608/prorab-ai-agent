import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type Page } from "@playwright/test";

// MVP-I5, with the production build: pages run only our own scripts, set by a content security policy, and still
// work, including photos that go to and come from the file store on another address. The company comes from
// e2e/setup/money-company.ts.

const REAL = "http://localhost:3001";
/** The name of the session cookie, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const SESSION_COOKIE = "session";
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
  if (cookie) await context.addCookies([{ name: SESSION_COOKIE, value: cookie, url: REAL }]);
  await context.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { violations: string[] }).violations = seen;
    document.addEventListener("securitypolicyviolation", (event) => seen.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  return context.newPage();
}

const violations = (page: Page) => page.evaluate(() => (window as unknown as { violations: string[] }).violations);

test("a page allows only the scripts with its nonce, and a script put into it does not run", async ({ browser }) => {
  const page = await open(browser, null);
  const response = await page.goto("/account/sign-in");
  const policy = response!.headers()["content-security-policy"];
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
  expect(nonce, "the policy has a nonce").toBeTruthy();
  expect(policy).not.toContain("unsafe-eval");
  // Every script of the page carries the nonce of this response.
  const scripts = await page.locator("script").evaluateAll((elements) => elements.map((element) => (element as HTMLScriptElement).nonce));
  expect(scripts.length).toBeGreaterThan(0);
  expect(new Set(scripts)).toEqual(new Set([nonce]));
  // A new request gets a new nonce.
  const again = (await page.request.get("/account/sign-in")).headers()["content-security-policy"];
  expect(again).not.toBe(policy);

  // Markup put into the page, as with a gap for cross-site scripting: its inline handler must not run.
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", `<img src="data:," onerror="window.injected = true" alt="">`));
  await expect.poll(() => violations(page)).toContainEqual(expect.stringMatching(/^script-src-attr/));
  expect(await page.evaluate(() => (window as unknown as { injected?: boolean }).injected)).toBeUndefined();
});

test("with the policy a photo is added on the phone and shown to the office, and nothing is refused", async ({ browser }) => {
  test.setTimeout(60_000);
  const phone = await open(browser, setup.specialist.cookie, true);
  await phone.goto(`/t/${setup.slug}/work/${setup.orders.cancelAfter.visitId}`);
  await phone.getByRole("region", { name: "Notes and photos" }).getByLabel("Add photo").setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: PIXEL });
  await expect(phone.getByText("pixel.png was added.")).toBeVisible();
  expect(await violations(phone)).toEqual([]);

  const office = await open(browser, setup.office);
  for (const path of ["", "/calendar", "/orders", "/invoices", "/customers"]) {
    await office.goto(`/t/${setup.slug}${path}`);
    await expect(office.getByRole("heading", { level: 1 }).first()).toBeVisible();
  }
  await office.goto(`/t/${setup.slug}/orders/${setup.orders.cancelAfter.id}`);
  const photo = office.getByRole("img", { name: "pixel.png" });
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(1);
  expect(await violations(office)).toEqual([]);
});
