import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { REAL_URL } from "./ports";

// PILOT-F2, done when 1 and 2, with the real server, its worker and live updates. The company comes from
// e2e/setup/inbox-company.ts: an owner, an admin, and a visitor of the widget whose conversation waits for a person.

const REAL = REAL_URL;
/** The name of the session cookie, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const SESSION_COOKIE = "__Host-session";
/** Where the cookie belongs. Its prefix __Host- needs Secure and Path=/; Chromium refuses it with `url` on http. */
const HOST_COOKIE = { domain: new URL(REAL).hostname, path: "/", secure: true };
/** How soon a message of a visitor must be in the open inbox (PILOT-F2, done when 2). */
const LIVE_MS = 2_000;

interface Setup {
  slug: string;
  owner: string;
  colleague: string;
  visitorToken: string;
  conversationId: string;
}

let setup: Setup;

test.beforeAll(() => {
  const output = execFileSync("npx", ["tsx", "e2e/setup/inbox-company.ts"], { encoding: "utf8" });
  setup = JSON.parse(output.trim().split("\n").at(-1)!) as Setup;
});

async function openAs(browser: Browser, cookie: string): Promise<Page> {
  const context = await browser.newContext({ baseURL: REAL });
  await context.addCookies([{ name: SESSION_COOKIE, value: cookie, ...HOST_COOKIE }]);
  const page = await context.newPage();
  await page.goto(`/t/${setup.slug}/inbox/${setup.conversationId}`);
  // The page listens to live updates once React runs (src/ui/data/live.ts).
  await expect(page.locator("html[data-live]")).toBeAttached();
  return page;
}

function visitorSays(text: string) {
  execFileSync("npx", ["tsx", "e2e/setup/inbox-company.ts", "message", setup.visitorToken, text], { encoding: "utf8" });
}

test("a message of a visitor is in the open inbox within 2 seconds", async ({ browser }) => {
  const page = await openAs(browser, setup.owner);
  await expect(page.getByText("Can someone call me back?")).toBeVisible();
  visitorSays("I am at home until 18:00.");
  await expect(page.getByText("I am at home until 18:00.")).toBeVisible({ timeout: LIVE_MS });
});

test("two people cannot answer the same conversation without noticing", async ({ browser }) => {
  const owner = await openAs(browser, setup.owner);
  const colleague = await openAs(browser, setup.colleague);
  await owner.getByLabel("Reply", { exact: true }).fill("Olga here, I call you at 17:00.");
  await owner.getByLabel("Reply", { exact: true }).press("Enter");
  await expect(owner.getByRole("list", { name: "Inbox" }).getByText("Olga here, I call you at 17:00.")).toBeVisible();

  // The colleague sees at once who answers, and their field is closed.
  await expect(colleague.getByText("Olga answers this conversation.")).toBeVisible({ timeout: LIVE_MS * 2 });
  await expect(colleague.getByLabel("Reply", { exact: true })).toHaveCount(0);
  await expect(colleague.getByRole("button", { name: "Take over from Olga" })).toBeVisible();
});
