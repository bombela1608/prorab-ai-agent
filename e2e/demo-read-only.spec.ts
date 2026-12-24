import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { expectNoAxeErrors, reactStarted, scrollsSideways } from "./helpers";

// PILOT-F10: the banner of the demo and the read-only staff pages, with the mock API (MOCK_API=1).
// Done when 1: every staff page of a demo session has no enabled button or form that changes data. The pages come from
// the routes of src/app/t/[slug], so the page of a later story is walked without a change of this test.


/** The roles of /demo, as DEMO_ROLES in src/app/demo/paths.ts. */
const DEMO_ROLES = ["owner", "specialist"] as const;
type DemoRole = (typeof DEMO_ROLES)[number];

/** Starts a demo session as /demo does, and opens its first page. Returns the path of the company, such as /t/demo. */
async function startDemo(page: Page, role: DemoRole): Promise<string> {
  const answer = await page.request.post("/auth/demo", { data: { role } });
  expect(answer.status()).toBe(200);
  const { url } = (await answer.json()) as { url: string };
  await page.goto(url);
  await reactStarted(page);
  const company = new URL(page.url()).pathname.match(/^\/t\/[^/]+/)?.[0];
  expect(company, "the demo opens a page of its company").toBeTruthy();
  return company!;
}

const STAFF_PAGES = join("src", "app", "t", "[slug]");

/** The routes of the staff pages below /t/[slug], such as "/orders/[id]". The catch-all page of unknown paths is left out. */
function staffRoutes(): string[] {
  return (readdirSync(STAFF_PAGES, { recursive: true }) as string[])
    .filter((file) => file.endsWith(`${sep}page.tsx`) || file === "page.tsx")
    .map((file) => `/${relative(".", file).split(sep).slice(0, -1).join("/")}`.replace(/\/$/, ""))
    .filter((route) => !route.includes("[..."))
    .sort();
}

/** The last part of a route that names a record, such as [id]. */
const RECORD = /\/\[[^\]]+\]$/;
/** How many buttons of a page the walk presses at most, so a long list does not make the test run for minutes. */
const BUTTONS_PER_PAGE = 25;
/**
 * How many rows of a table the walk presses buttons in. The rows repeat the same buttons, and in a list a row button
 * opens its record, which costs a page load there and back: with all rows, /orders alone outlasted the test on CI.
 */
const ROWS_PER_TABLE = 3;
/** How long the walk waits for what a press opens, a dialog or a menu, before it looks. */
const SETTLE_MS = 150;
/** How long a press may wait for its button, which a dialog of the press before may still cover. */
const PRESS_MS = 2_000;

/** A request that changes data: a GraphQL change carries an Idempotency-Key; any other POST, PUT, PATCH or DELETE outside GraphQL. */
function changesData(request: Request): boolean {
  if (request.method() === "GET" || request.method() === "HEAD") return false;
  if (request.headers()["idempotency-key"]) return true;
  return !new URL(request.url()).pathname.endsWith("/graphql");
}

/** How long the first try waits for the page of a record, which a dev server may compile first. */
const OPEN_MS = 20_000;
/** How many buttons of a list the walk tries to find one that opens a record, as rows of a table do. */
const OPENERS_TRIED = 15;

/**
 * The address of a page: for a route with a record, the first record that the list above it opens, by a link or by a
 * button of a row. Null if the list opens none.
 */
async function addressOf(page: Page, company: string, route: string): Promise<string | null> {
  if (!RECORD.test(route)) return `${company}${route}`;
  const list = route.replace(RECORD, "");
  if (RECORD.test(list)) return null;
  const listAddress = `${company}${list}`;
  const others = new Set(staffRoutes().map((other) => `${company}${other}`));
  const isRecord = (path: string) => path.startsWith(`${listAddress}/`) && path.split("/").length === listAddress.split("/").length + 1 && !others.has(path);
  await page.goto(listAddress);
  await reactStarted(page);
  const links = await page.locator(`main a[href^="${listAddress}/"]`).evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href") ?? ""));
  const linked = links.map((href) => href.split(/[?#]/)[0]).find(isRecord);
  if (linked) return linked;
  // Buttons in rows first: a row of a table opens its record. The first open of a page compiles it on a dev server.
  const rows = page.locator("main tbody button:enabled");
  const buttons = (await rows.count()) > 0 ? rows : page.locator("main button:enabled");
  const tried = Math.min(await buttons.count(), OPENERS_TRIED);
  for (let index = 0; index < tried; index++) {
    await buttons.nth(index).click({ timeout: PRESS_MS }).catch(() => undefined);
    await page.waitForURL((url) => isRecord(url.pathname), { timeout: index === 0 ? OPEN_MS : PRESS_MS }).catch(() => undefined);
    const path = new URL(page.url()).pathname;
    if (isRecord(path)) return path;
    await page.keyboard.press("Escape");
    if (path !== listAddress) {
      await page.goto(listAddress);
      await reactStarted(page);
    }
  }
  return null;
}

/** Presses every enabled button of the page, and of each dialog or menu that a press opens. Adds what they changed to `changes`. */
async function pressEverything(page: Page, address: string, changes: string[]) {
  const back = async () => {
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.keyboard.press("Escape").catch(() => undefined);
    if (new URL(page.url()).pathname !== new URL(address, page.url()).pathname) {
      await page.goto(address);
      await reactStarted(page);
    }
  };
  const buttons = (): Locator => page.locator("main button:enabled, main [role=button]:not([aria-disabled=true])");
  const total = await buttons().count();
  let pressed = 0;
  for (let index = 0; index < total && pressed < BUTTONS_PER_PAGE; index++) {
    const button = buttons().nth(index);
    if (!(await button.isVisible().catch(() => false))) continue;
    // One look with a time limit: a press before may have changed the list, and a button that is gone would make a look
    // without a limit wait until the test ends. A button that is gone is left out.
    const seen = await button
      .evaluate(
        (node) => ({
          inBanner: Boolean(node.closest("[aria-label=Demo]")),
          row: (node.closest("tbody tr") as HTMLTableRowElement | null)?.sectionRowIndex ?? -1,
          name: node.textContent?.trim() || node.getAttribute("aria-label") || "",
        }),
        undefined,
        { timeout: PRESS_MS },
      )
      .catch(() => null);
    // The banner of the demo ends the session; it has tests of its own below.
    if (!seen || seen.inBanner || seen.row >= ROWS_PER_TABLE) continue;
    const name = seen.name || `button ${index}`;
    pressed += 1;
    const before = changes.length;
    await button.click({ timeout: PRESS_MS }).catch(() => undefined);
    await page.waitForTimeout(SETTLE_MS);
    for (let at = before; at < changes.length; at++) changes[at] = `${changes[at]} after "${name}"`;
    // A dialog or menu that the press opened: its buttons and items are pressed too, each after opening it again.
    const inner = page.locator("[role=dialog] button:enabled, [role=alertdialog] button:enabled, [role=menu] [role=menuitem]:not([data-disabled])");
    const innerCount = Math.min(await inner.count(), BUTTONS_PER_PAGE);
    for (let innerIndex = 0; innerIndex < innerCount; innerIndex++) {
      const item = inner.nth(innerIndex);
      if (!(await item.isVisible().catch(() => false))) break;
      const itemName = (await item.textContent({ timeout: PRESS_MS }).catch(() => ""))?.trim() || `item ${innerIndex}`;
      const mark = changes.length;
      await item.click({ timeout: PRESS_MS }).catch(() => undefined);
      await page.waitForTimeout(SETTLE_MS);
      for (let at = mark; at < changes.length; at++) changes[at] = `${changes[at]} after "${name}" → "${itemName}"`;
      await back();
      if (innerIndex + 1 < innerCount) {
        await buttons().nth(index).click({ timeout: PRESS_MS }).catch(() => undefined);
        await page.waitForTimeout(SETTLE_MS);
      }
    }
    await back();
  }
}

/** Opens one staff page of the role and lists each change that a button sent, with the button. */
async function walk(page: Page, role: DemoRole, route: string) {
  const company = await startDemo(page, role);
  const address = await addressOf(page, company, route);
  // A page of a record that the demo company does not have, such as an import, has nothing to walk.
  test.skip(address === null, `The demo has no record for ${route}.`);
  const changes: string[] = [];
  // Changes never reach the mock: a change that a button sends fails the test, and the next presses see the same data.
  await page.route("**/*", async (intercepted) => {
    if (!changesData(intercepted.request())) return intercepted.continue();
    changes.push(`${intercepted.request().method()} ${new URL(intercepted.request().url()).pathname}`);
    await intercepted.abort();
  });
  await page.goto(address!);
  await reactStarted(page);
  // The banner is on every page, also on "not found" for a page that the role may not open.
  await expect(page.getByRole("region", { name: "Demo" })).toBeVisible();
  await pressEverything(page, address!, changes);
  expect(changes, `buttons on ${address} that sent a change in the demo`).toEqual([]);
}

test.describe("every staff page in the demo has no enabled button or form that changes data", () => {
  // A page with a long list presses up to BUTTONS_PER_PAGE buttons, and some of them open another page first.
  test.describe.configure({ mode: "parallel", timeout: 300_000 });
  for (const role of DEMO_ROLES) {
    for (const route of staffRoutes()) {
      test(`${route || "/"} as the ${role}`, async ({ page }) => {
        await walk(page, role, route);
      });
    }
  }
});

test("a form of the demo opens and can be filled in, and its save button is disabled with the reason", async ({ page }) => {
  const company = await startDemo(page, "owner");
  await page.goto(`${company}/settings/tax`);
  await reactStarted(page);
  const save = page.getByRole("main").getByRole("button", { name: "Save" });
  await expect(save).toBeDisabled();
  await expect(save).toHaveAccessibleDescription(/Changes are switched off in the demo\./);
  const field = page.getByRole("main").getByRole("textbox").first();
  await field.fill("Invented");
  await expect(field).toHaveValue("Invented");
});

// The new order is no Form, and an empty order sends nothing, so the walk above cannot see its button.
test("a new order can be filled in, and its create button is disabled with the reason", async ({ page }) => {
  const company = await startDemo(page, "owner");
  await page.goto(`${company}/orders/new`);
  await reactStarted(page);
  const create = page.getByRole("main").getByRole("button", { name: /^Create order/ });
  await expect(create).toBeDisabled();
  await expect(create).toHaveAccessibleDescription(/Changes are switched off in the demo\./);
  await page.getByLabel("Job name (optional)").fill("Invented job");
  await expect(page.getByLabel("Job name (optional)")).toHaveValue("Invented job");
});

// #691: a sent quote has its changes in the page header, which the walk above does not reach in the mock.
test("a sent quote shows Change and Withdraw disabled with the reason", async ({ page }) => {
  const company = await startDemo(page, "owner");
  await page.goto(`${company}/quotes?view=open`);
  await reactStarted(page);
  // A quote known to be sent: its row says Sent. The mock has sent quotes (src/mocks/quotes.ts).
  const sent = page.getByRole("main").getByRole("row").filter({ has: page.getByRole("cell", { name: "Sent", exact: true }) }).first();
  await sent.getByRole("rowheader").getByRole("button").click();
  await expect(page).toHaveURL(new RegExp(`${company}/quotes/[^/?]+$`));
  await reactStarted(page);
  for (const name of ["Change", "Withdraw"]) {
    const button = page.getByRole("main").getByRole("button", { name, exact: true });
    await expect(button).toBeDisabled();
    await expect(button).toHaveAccessibleDescription(/Changes are switched off in the demo\./);
  }
});

// PILOT-F4.3: a sent quote can be accepted by phone, which the demo switches off with the reason, as Change and Withdraw.
test("a sent quote shows Accept by phone disabled with the reason", async ({ page }) => {
  const company = await startDemo(page, "owner");
  await page.goto(`${company}/quotes?view=open`);
  await reactStarted(page);
  const sent = page.getByRole("main").getByRole("row").filter({ has: page.getByRole("cell", { name: "Sent", exact: true }) }).first();
  await sent.getByRole("rowheader").getByRole("button").click();
  await expect(page).toHaveURL(new RegExp(`${company}/quotes/[^/?]+$`));
  await reactStarted(page);
  const accept = page.getByRole("main").getByRole("button", { name: "Accepted by phone", exact: true });
  await expect(accept).toBeDisabled();
  await expect(accept).toHaveAccessibleDescription(/Changes are switched off in the demo\./);
});

// A draft quote can be looked at in the demo, not changed or sent: it shows its preview, and Send is switched off.
test("a draft quote shows its preview, and Send disabled with the reason", async ({ page }) => {
  const company = await startDemo(page, "owner");
  await page.goto(`${company}/quotes?view=open`);
  await reactStarted(page);
  const draft = page.getByRole("main").getByRole("row").filter({ has: page.getByRole("cell", { name: "Draft", exact: true }) }).first();
  await draft.getByRole("rowheader").getByRole("button").click();
  await expect(page).toHaveURL(new RegExp(`${company}/quotes/[^/?]+$`));
  await reactStarted(page);
  const main = page.getByRole("main");
  // The draft is shown as the customer would get it, with the reason in place of its fields.
  await expect(main.getByText("Changes are switched off in the demo.").first()).toBeVisible();
  await expect(main.getByLabel("Valid until")).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Add service" })).toHaveCount(0);
  const send = main.getByRole("button", { name: /^Send to / });
  await expect(send).toBeDisabled();
  await expect(send).toHaveAccessibleDescription(/Changes are switched off in the demo\./);
});

for (const [name, viewport] of [
  ["desktop", { width: 1280, height: 800 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test(`the banner says what the demo is, on a ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await startDemo(page, "owner");
    const banner = page.getByRole("region", { name: "Demo" });
    await expect(banner).toContainText("Demo of an invented company. Changes are switched off.");
    await expect(banner.getByRole("button", { name: "Create your company" })).toBeVisible();
    await expect(banner.getByRole("button", { name: "Leave the demo" })).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);
    await expectNoAxeErrors(page);
  });
}

test("Create your company ends the demo session and opens the sign-up", async ({ page }) => {
  const company = await startDemo(page, "owner");
  await page.getByRole("region", { name: "Demo" }).getByRole("button", { name: "Create your company" }).click();
  await expect(page).toHaveURL(/\/account\/sign-up$/);
  // Without the session, a page of the demo company opens /demo with "The demo has ended" (#585).
  await page.goto(company);
  await expect(page).toHaveURL(/\/demo\?ended=1$/);
});

test("Leave the demo ends the demo session and opens the website", async ({ page, baseURL }) => {
  const company = await startDemo(page, "specialist");
  // The website is APP_URL without app., which in a test is the server itself; its start page may lead on to sign-in.
  const website = page.waitForRequest((request) => request.isNavigationRequest() && request.url() === `${baseURL}/`);
  await page.getByRole("region", { name: "Demo" }).getByRole("button", { name: "Leave the demo" }).click();
  await website;
  // Without the session, a page of the demo company opens /demo with "The demo has ended" (#585).
  await page.goto(company);
  await expect(page).toHaveURL(/\/demo\?ended=1$/);
});
