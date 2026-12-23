import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { REAL_URL, REAL_WIDGET_URL } from "./ports";

// PILOT-F1 and done when 2 of PILOT-B1: the chat widget on a website of a company, with the real server, database and
// worker. The websites of the test are served by the spec itself. Only Chrome runs here; Firefox, Safari, WordPress and
// Lighthouse are checked by hand, as docs/operations.md#checking-the-chat-widget says.

const REAL = REAL_URL;
const WIDGET = REAL_WIDGET_URL;
/** The website that the widget allows, as in e2e/setup/widget-company.ts. */
const ALLOWED = "http://localhost:4173";
/** A website that the owner did not allow. */
const OTHER = "http://localhost:4174";
const PHONE = { width: 390, height: 844 };

interface Setup {
  slug: string;
  cookie: string;
  key: string;
}

let setup: Setup;

/**
 * The websites of the test are answered by the spec, so Chrome counts them as public, and refuses their calls to
 * widget.localhost without this permission. Online both are public addresses, and the check does not apply.
 */
const LOCAL_NETWORK = ["local-network-access"];
test.use({ permissions: LOCAL_NETWORK });

test.beforeAll(() => {
  const output = execFileSync("npx", ["tsx", "e2e/setup/widget-company.ts"], { encoding: "utf8" });
  setup = JSON.parse(output.trim().split("\n").at(-1)!) as Setup;
});

/** The owner answers the newest conversation, as the inbox of PILOT-F2 will. */
function answer(text: string) {
  execFileSync("npx", ["tsx", "e2e/setup/widget-company.ts", "answer", setup.slug, setup.cookie, text], { encoding: "utf8" });
}

/**
 * Serves a plain page of a company at the origin, with the one line of the widget. Its Content-Security-Policy allows
 * only our address, as done when 2 of PILOT-F1 asks.
 */
async function website(page: Page, origin: string, key = setup.key) {
  await page.route(`${origin}/**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: { "content-security-policy": `default-src 'none'; script-src ${WIDGET}; frame-src ${WIDGET}` },
      body: `<!doctype html><html lang="en"><head><title>Bright Home</title></head><body><h1>Bright Home plumbing</h1><p>We fix sinks.</p><script src="${WIDGET}/widget.js?key=${key}" defer></script></body></html>`,
    }),
  );
}

/** Errors that the page of the company shows in its console. */
function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

const chatButton = (page: Page) => page.getByRole("button", { name: "Chat with us" });
const chat = (page: Page) => page.frameLocator(`iframe[src^="${WIDGET}/frame"]`);

test.describe("the chat on the website of a company", () => {
  test("a visitor asks a question, a person answers, and a reload continues the conversation", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = errorsOf(page);
    await website(page, ALLOWED);
    await page.goto(`${ALLOWED}/`);
    await chatButton(page).click();

    const frame = chat(page);
    await frame.getByLabel("Message").fill("My sink is blocked");
    await frame.getByRole("button", { name: "Send" }).click();
    // The message appears at once. No AI answers yet, so the chat does not say that an answer is being written (#151).
    await expect(frame.getByText("My sink is blocked")).toBeVisible();
    await expect(frame.getByText("An answer is being written…")).toHaveCount(0);
    await expect(frame.getByRole("button", { name: "Talk to a person" })).toBeVisible();

    answer("Hi, Ben here. Friday at 14:00 works.");
    // The answer of a person shows their first name and no AI badge.
    await expect(frame.getByText("Hi, Ben here. Friday at 14:00 works.")).toBeVisible({ timeout: 30_000 });
    await expect(frame.getByText("Ben", { exact: true })).toBeVisible();
    await expect(frame.getByTitle("Written by AI")).toHaveCount(0);

    // Closed, a new answer shows a number on the button.
    await frame.getByRole("button", { name: "Close the chat" }).click();
    await expect(chatButton(page)).toBeFocused();
    answer("Please send your address.");
    await expect(page.locator("div").getByText("1", { exact: true })).toBeVisible({ timeout: 30_000 });
    await chatButton(page).click();
    await expect(frame.getByText("Please send your address.")).toBeVisible();

    await page.reload();
    await chatButton(page).click();
    await expect(chat(page).getByText("My sink is blocked")).toBeVisible();
    await expect(chat(page).getByText("Please send your address.")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("another website cannot show the chat (PILOT-B1, done when 2)", async ({ page }) => {
    const refused: string[] = [];
    page.on("console", (message) => {
      if (message.text().includes("frame-ancestors")) refused.push(message.text());
    });
    await website(page, OTHER);
    await page.goto(`${OTHER}/`);
    await chatButton(page).click();
    await expect.poll(() => refused.length, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(chat(page).getByLabel("Message")).toHaveCount(0);
  });

  test("a key whose chat cannot start shows no button and no error", async ({ page }) => {
    const errors = errorsOf(page);
    await website(page, ALLOWED, "wk_unknownkeyunknownkey00");
    await page.goto(`${ALLOWED}/`);
    await page.waitForLoadState("networkidle");
    await expect(chatButton(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("the button of a script kept from before the widget was switched off goes away on the first click (#179)", async ({ page }) => {
    // The browser keeps /widget.js for 5 minutes, so a page can still start the button of a widget switched off since.
    // Only its own websites may frame the page that tells the button to go away (#218).
    await website(page, ALLOWED);
    await page.goto(`${ALLOWED}/`);
    await expect(chatButton(page)).toBeVisible();
    const toggle = (state: "off" | "on") => execFileSync("npx", ["tsx", "e2e/setup/widget-company.ts", state, setup.key], { encoding: "utf8" });
    toggle("off");
    try {
      await chatButton(page).click();
      await expect(chatButton(page)).toHaveCount(0, { timeout: 15_000 });
      await expect(page.locator("iframe")).toHaveCount(0);
    } finally {
      toggle("on");
    }
  });

  // #179: the widget host answers only the paths of the widget, and the application host none of them.
  test("the widget host answers only the chat, and the application host not the chat", async ({ page }) => {
    expect((await page.goto(`${WIDGET}/account/sign-in`))?.status()).toBe(404);
    expect((await page.goto(`${WIDGET}/t/${setup.slug}`))?.status()).toBe(404);
    expect((await page.goto(`${WIDGET}/frame?key=${setup.key}`))?.status()).toBe(200);
    expect((await page.goto(`${REAL}/frame?key=${setup.key}`))?.status()).toBe(404);
    expect((await page.goto(`${REAL}/health`))?.status()).toBe(200);
  });

  test("on a phone the chat fills the screen, and the back button closes it", async ({ browser }) => {
    const context = await browser.newContext({ viewport: PHONE, baseURL: REAL, permissions: LOCAL_NETWORK });
    const page = await context.newPage();
    await website(page, ALLOWED);
    await page.goto(`${ALLOWED}/`);
    await chatButton(page).click();
    const box = await page.locator(`iframe[src^="${WIDGET}/frame"]`).boundingBox();
    expect(box).toMatchObject({ x: 0, y: 0, width: PHONE.width, height: PHONE.height });
    await page.goBack();
    await expect(page.locator(`iframe[src^="${WIDGET}/frame"]`)).toBeHidden();
    expect(page.url()).toBe(`${ALLOWED}/`);
    await context.close();
  });
});
