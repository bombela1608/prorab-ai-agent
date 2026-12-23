import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { reactStarted } from "./helpers";
import { tourCheck, tourNextMissing, tourStepMissing } from "./tour";
import { signUpAndConfirm, uniqueEmail } from "./real";

// PILOT-I6.1 (#588): the demo on the production build, with the real server and the demo copy of `npm run demo:build`.
// The start of each role from sign-in, a refused change with its reason on each kind of page, a real login that is
// signed out only after a question, the end of a demo session after its 4 hours, the nightly switch to a new copy
// with a page open, and every stored mutation refused through HTTP. The start as owner and one refused change are part
// of the release gate (@release-gate).

/** The name of the session cookie, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const SESSION_COOKIE = "__Host-session";
/** The reason of every refused change in the demo, errors.demo of the message file. */
const DEMO_REASON = "Changes are switched off in the demo.";
/** The code and reason of a refused mutation, as demoRefusalSchema in src/platform/graphql/server.ts. */
const REFUSAL = { code: "READ_ONLY", reason: "demo" };
/** The stored operations of our pages, by hash, which the production build alone accepts (scripts/operations.ts). */
const STORED_OPERATIONS = "src/generated/graphql/operations.json";
/** The header that marks a change sent by our pages (IDEMPOTENCY_KEY_HEADER). */
const IDEMPOTENCY_KEY = "idempotency-key";
/** A build of the demo copy with its year of data takes 1 to 4 minutes, longer on a busy computer. */
const BUILD_MS = 480_000;
const PHONE = { width: 390, height: 844 };
/** The orders found by the number of the order of the tour, SO-512 (SEARCH_PARAM of the orders list). */
const TOUR_ORDER_SEARCH = "/t/demo/orders?search=SO-512";

type Role = "owner" | "specialist";
const ROLE_BUTTONS: Record<Role, string> = { owner: "Look as the owner", specialist: "Look as the specialist" };

/** Builds a new copy of the demo company and gives it the address `demo`, as the release and each night do. */
function buildDemo() {
  execFileSync("npm", ["run", "demo:build"], { stdio: ["ignore", "ignore", "inherit"], timeout: BUILD_MS });
}

test.beforeAll(() => {
  test.setTimeout(BUILD_MS);
  buildDemo();
  // About a dozen starts below, and each run locally comes from the same address as the last.
  execFileSync("npx", ["tsx", "e2e/setup/forget-demo-starts.ts"], { stdio: ["ignore", "ignore", "inherit"] });
});

/** A browser of its own, so each visitor has a session of their own. */
async function visitor(browser: Browser, phone = false): Promise<Page> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL, ...(phone ? { viewport: PHONE } : {}) });
  return context.newPage();
}

/** Opens the demo as a visitor does: from sign-in, through "Try the demo", to the first page of the role. The tour of the
 * role starts there (PILOT-F11); it is ended unless the test is about it, so its box covers nothing. */
async function startFromSignIn(page: Page, role: Role, keepTour = false) {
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

/** Counts the changes the page sends: our pages mark each with the idempotency key. */
function countChanges(page: Page): () => number {
  let changes = 0;
  page.on("request", (request) => {
    if (request.headers()[IDEMPOTENCY_KEY]) changes += 1;
  });
  return () => changes;
}

/** A button that cannot be pressed and tells why, to the eye on hover and to a screen reader. */
async function expectRefused(button: Locator) {
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute("title", DEMO_REASON);
  await expect(button).toHaveAccessibleDescription(`Not available: ${DEMO_REASON}`);
}

test("@release-gate the owner starts the demo from sign-in and sees the dashboard of the demo company", async ({ browser }) => {
  const page = await visitor(browser);
  await startFromSignIn(page, "owner");
  await expect(page.getByRole("heading", { name: /^Today, /, level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: /^Today's visits/ })).toContainText("Dina Roy");
  await page.context().close();
});

/** The `data-tour` of each step of the office tour (TOUR_TARGET of src/app/demo/tour-targets.ts), in order. */
const OFFICE_TOUR = ["dashboard-numbers", "conversation", "lead-stages", "quote-lines", "order-steps", "calendar", "invoice-money", "payments-list", "customer-history", "demo-banner"];

test("@release-gate the office tour finds the records and the element of every step in the demo copy", async ({ browser }) => {
  const page = await visitor(browser);
  await startFromSignIn(page, "owner", true);
  for (const [index, target] of OFFICE_TOUR.entries()) {
    const number = index + 1;
    const box = page.getByRole("dialog");
    await expect(box, `step ${number} shows its box`).toContainText(`${number} of ${OFFICE_TOUR.length}`);
    // A record of DEMO_RECORDS missing from the copy opens "not found", without the element of the step.
    await expect(page.locator(`[data-tour="${target}"]`).first(), `step ${number} finds its element "${target}"`).toBeVisible();
    await expect(page.locator("[data-tour-spotlight]"), `step ${number} lights its element`).toHaveCount(1);
    if (number < OFFICE_TOUR.length) await box.getByRole("button", { name: "Next" }).click();
  }
  await expect(page.getByRole("dialog").getByRole("button", { name: "Take the phone tour" })).toBeVisible();
  await page.context().close();
});

/** The `data-tour` of each step of the phone tour (PHONE_TOUR of src/app/demo/tours.ts), in order. */
const PHONE_TOUR = ["work-visits", "visit-next-step", "visit-steps", "visit-extras", "demo-banner"];

test("the phone tour finds the visit and the element of every step in the demo copy", async ({ browser }) => {
  const page = await visitor(browser, true);
  await startFromSignIn(page, "specialist", true);
  for (const [index, target] of PHONE_TOUR.entries()) {
    const number = index + 1;
    const box = page.getByRole("dialog");
    await expect(box, `step ${number} shows its box`).toContainText(`${number} of ${PHONE_TOUR.length}`);
    await expect(page.locator(`[data-tour="${target}"]`).first(), `step ${number} finds its element "${target}"`).toBeVisible();
    await expect(page.locator("[data-tour-spotlight]"), `step ${number} lights its element`).toHaveCount(1);
    if (number < PHONE_TOUR.length) await box.getByRole("button", { name: "Next" }).click();
  }
  await expect(page.getByRole("dialog").getByRole("button", { name: "Take the office tour" })).toBeVisible();
  await page.context().close();
});

test("the specialist starts the demo from sign-in on the phone and sees the visits of today", async ({ browser }) => {
  const page = await visitor(browser, true);
  await startFromSignIn(page, "specialist");
  await expect(page.getByRole("heading", { name: "My visits", level: 1 })).toBeVisible();
  await expect(page.locator("main a[href*='/work/']").first()).toBeVisible();
  await page.context().close();
});

test.describe("refused changes, with the reason on the page", () => {
  test("the dashboard: a new order from its header can be filled in but not saved", async ({ browser }) => {
    const page = await visitor(browser);
    const changes = countChanges(page);
    await startFromSignIn(page, "owner");
    await page.getByRole("link", { name: "New order" }).click();
    await expect(page).toHaveURL(/\/t\/demo\/orders\/new$/);
    await expectRefused(page.getByRole("button", { name: "Create order" }));
    expect(changes()).toBe(0);
    await page.context().close();
  });

  test("an order: a note cannot be added", async ({ browser }) => {
    const page = await visitor(browser);
    const changes = countChanges(page);
    await startFromSignIn(page, "owner");
    // Found by its number: the newest orders of the calendar fill the first page of the list.
    await page.goto(TOUR_ORDER_SEARCH);
    await page.getByRole("button", { name: "SO-512", exact: true }).click();
    await expect(page).toHaveURL(/\/t\/demo\/orders\/[^/]+$/);
    await page.getByRole("textbox", { name: "Note" }).fill("Call before the visit");
    await expectRefused(page.getByRole("button", { name: "Add note" }));
    expect(changes()).toBe(0);
    await page.context().close();
  });

  test("the calendar: a visit dragged to another time stays, and the reason is shown", async ({ browser }) => {
    const page = await visitor(browser);
    const changes = countChanges(page);
    await startFromSignIn(page, "owner");
    await page.goto("/t/demo/calendar");
    // A visit that can move: done and past visits of the year of data are plain buttons, not draggable ones.
    const visit = page.locator("main button[aria-roledescription='draggable']").filter({ hasText: /^\d{1,2}:\d{2}–\d{1,2}:\d{2} · / }).first();
    await expect(visit).toBeVisible();
    // The columns of eleven employees are wider than the window: the mouse reaches only a visit on the screen.
    await visit.scrollIntoViewIfNeeded();
    const label = (await visit.textContent())!;
    const box = (await visit.boundingBox())!;
    // Taken in its middle: the top of a visit at the start of the day lies under the sticky row of names.
    const middle = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, middle);
    await page.mouse.down();
    // Moved in steps, so the drag starts and passes over other times.
    await page.mouse.move(box.x + box.width / 2, middle + 40, { steps: 5 });
    await page.mouse.move(box.x + box.width / 2, middle + 120, { steps: 10 });
    await page.mouse.up();
    await expect(page.getByRole("status").filter({ hasText: DEMO_REASON }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: label.slice(0, 20) }).first()).toBeVisible();
    expect(changes()).toBe(0);
    await page.context().close();
  });

  test("@release-gate an invoice: a payment can be filled in but not recorded", async ({ browser }) => {
    const page = await visitor(browser);
    const changes = countChanges(page);
    await startFromSignIn(page, "owner");
    // The invoice of the tour, paid in part, so a payment can still be recorded (DEMO_NUMBERS in src/modules/demo/build.ts).
    // It is opened from its order, the order of the tour: the lists of a year of data change with the day of the build.
    await page.goto(TOUR_ORDER_SEARCH);
    await page.getByRole("button", { name: "SO-512", exact: true }).click();
    await page.getByRole("link", { name: "INV-1104", exact: true }).click();
    await expect(page).toHaveURL(/\/t\/demo\/invoices\/[^/]+$/);
    await page.getByRole("button", { name: "Record payment" }).click();
    const dialog = page.getByRole("dialog", { name: "Record payment" });
    await expect(dialog.getByText(DEMO_REASON).first()).toBeVisible();
    await expectRefused(dialog.getByRole("button", { name: /^Record \$/ }));
    expect(changes()).toBe(0);
    await page.context().close();
  });

  test("/work: the specialist cannot start a visit", async ({ browser }) => {
    const page = await visitor(browser, true);
    const changes = countChanges(page);
    await startFromSignIn(page, "specialist");
    await page.locator("main a[href*='/work/']").first().click();
    await expect(page).toHaveURL(/\/t\/demo\/work\/[^/]+$/);
    await expectRefused(page.getByRole("button", { name: "On my way" }));
    expect(changes()).toBe(0);
    await page.context().close();
  });
});

/** The pages of the office tour, by the element of their step: the walk of the tour opens the records of the demo copy. */
async function officeTourPages(page: Page): Promise<Record<string, string>> {
  const pages: Record<string, string> = {};
  for (const [index, target] of OFFICE_TOUR.entries()) {
    await tourCheck(expect(page.locator(`[data-tour="${target}"]`).first()).toBeVisible(), () => tourStepMissing("office", index, OFFICE_TOUR, page.url()));
    pages[target] = new URL(page.url()).pathname;
    if (index + 1 < OFFICE_TOUR.length) {
      const next = page.getByRole("dialog").getByRole("button", { name: "Next" });
      await tourCheck(expect(next).toBeVisible(), () => tourNextMissing("office", index, OFFICE_TOUR, page.url()));
      await next.click();
    }
  }
  await page.getByRole("dialog").getByRole("button", { name: "End tour" }).click();
  return pages;
}

// PILOT-I6 done when 1: a refused change on each page of the tours. The dashboard, the order, the calendar, the invoice
// and the visit of /work have their own tests above; these are the other pages of the office tour.
test("every other page of the office tour refuses a change, with the reason", async ({ browser }) => {
  const page = await visitor(browser);
  await startFromSignIn(page, "owner", true);
  const pages = await officeTourPages(page);
  const changes = countChanges(page);

  // The conversation of the inbox: a reply cannot be sent.
  await page.goto(pages["conversation"]);
  await expectRefused(page.getByRole("button", { name: "Send", exact: true }));

  // Leads: a new lead can be filled in but not saved.
  await page.goto(pages["lead-stages"]);
  await page.getByRole("button", { name: "New lead" }).click();
  await expectRefused(page.getByRole("dialog", { name: "New lead" }).getByRole("button", { name: "Save" }));

  // Payments: a payment cannot be taken back.
  await page.goto(pages["payments-list"]);
  await page.getByRole("button", { name: "Take back" }).first().click();
  await expectRefused(page.getByRole("dialog").getByRole("button", { name: "Take back" }));

  // The customer: a note cannot be added.
  await page.goto(`${pages["customer-history"]}?tab=notes`);
  await expectRefused(page.getByRole("button", { name: "Add note" }));
  expect(changes()).toBe(0);

  // The quote: withdrawing it is sent and refused by the server, with the reason, and the quote still waits.
  // Its button is not switched off as on the other pages (#691).
  await page.goto(pages["quote-lines"]);
  await page.getByRole("button", { name: "Withdraw", exact: true }).click();
  await page.getByRole("button", { name: "Withdraw the quote" }).click();
  await expect(page.getByRole("alert").filter({ hasText: DEMO_REASON })).toBeVisible();
  await page.reload();
  await expect(page.getByText("To approve").first()).toBeVisible();
  await page.context().close();
});

test("a real login is signed out only after the question, and stays signed in without it", async ({ page }) => {
  test.setTimeout(120_000);
  const email = uniqueEmail("demo-real");
  await signUpAndConfirm(page, email, "Rita Real");
  await page.goto("/demo");
  await reactStarted(page);
  await page.getByRole("button", { name: ROLE_BUTTONS.owner }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(`You are signed in as ${email}. Sign out to open the demo. Your choice stays.`);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  // Still the real login: its page of new companies opens, not sign-in.
  await page.goto("/account/companies/new");
  await expect(page).toHaveURL(/\/account\/companies\/new$/);

  await page.goto("/demo");
  await reactStarted(page);
  await page.getByRole("button", { name: ROLE_BUTTONS.owner }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sign out and open the demo" }).click();
  await page.waitForURL(/\/t\/demo$/);
  await expect(page.getByRole("region", { name: "Demo" })).toBeVisible();
});

test("a demo session ends after its 4 hours, and the next page offers to start again", async ({ browser }) => {
  const page = await visitor(browser);
  await startFromSignIn(page, "owner");
  const token = (await page.context().cookies()).find((cookie) => cookie.name === SESSION_COOKIE)!.value;
  execFileSync("npx", ["tsx", "e2e/setup/end-demo-session.ts", token], { stdio: ["ignore", "ignore", "inherit"] });
  await page.goto("/t/demo/orders");
  await expect(page).toHaveURL(/\/demo\?ended=1$/);
  await expect(page.getByText("The demo has ended")).toBeVisible();
  await page.getByRole("button", { name: ROLE_BUTTONS.owner }).click();
  await page.waitForURL(/\/t\/demo$/);
  await page.context().close();
});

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

test("every stored mutation of the staff pages is refused through HTTP for both demo roles", async ({ browser }) => {
  const stored = (JSON.parse(readFileSync(STORED_OPERATIONS, "utf8")) as { staff: Record<string, string> }).staff;
  const mutations = Object.entries(stored).flatMap(([hash, text]) => {
    const name = /^mutation\s+(\w+)/.exec(text.trim())?.[1];
    return name ? [{ hash, name }] : [];
  });
  expect(mutations.length).toBeGreaterThan(0);
  for (const role of ["owner", "specialist"] as const) {
    const page = await visitor(browser);
    const started = await page.request.post("/auth/demo", { data: { role } });
    expect(started.status()).toBe(200);
    for (const { hash, name } of mutations) {
      // Without variables: the refusal comes before the input is read.
      const answer = await page.request.post("/t/demo/graphql", {
        headers: { [IDEMPOTENCY_KEY]: crypto.randomUUID() },
        data: { operationName: name, extensions: { persistedQuery: { version: 1, sha256Hash: hash } } },
      });
      expect(answer.status(), `${role}: ${name}`).toBe(200);
      const body = (await answer.json()) as { data?: Record<string, { errors?: { code: string; reason: string }[] } | null>; errors?: unknown };
      expect(body.errors, `${role}: ${name}`).toBeUndefined();
      const payloads = Object.values(body.data ?? {});
      expect(payloads.length, `${role}: ${name}`).toBeGreaterThan(0);
      for (const payload of payloads) expect(payload?.errors?.[0], `${role}: ${name}`).toMatchObject(REFUSAL);
    }
    await page.context().close();
  }
});
