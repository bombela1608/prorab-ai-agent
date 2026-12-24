import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { writeAnswers } from "./ai-answers";

// PILOT-I1, Done when 3, the part that runs against fakes now (#458): AI answers a visitor of the website of a
// company, the visitor asks for a person, a person of the office takes the conversation in the inbox, and the reply
// reaches the chat on the website, without a reload. The real server, its worker and the fake language model, whose
// answers e2e/ai-answers.ts writes (playwright.config.ts).

/** The name of the session cookie, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const SESSION_COOKIE = "__Host-session";
/** The website of the test, as in e2e/setup/chat-company.ts. */
const WEBSITE = "http://localhost:4173";
/** How long the worker may take for the answer of AI: it runs about every second. */
const AI_MS = 30_000;
/** How soon the reply of a person must be in the open chat. */
const LIVE_MS = 10_000;
const QUESTION = "Do you also clean windows on the second floor?";
const AI_ANSWER = "Yes, we clean windows on every floor.";
const REPLY = "Olga here. Yes, and we bring a ladder.";

interface Setup {
  slug: string;
  office: string;
  officeName: string;
  key: string;
}

let setup: Setup;

/**
 * The websites of the test are answered by the spec, so Chrome counts them as public, and refuses their calls to
 * widget.localhost without this permission. Online both are public addresses, and the check does not apply.
 */
test.use({ permissions: ["local-network-access"] });

test.beforeAll(() => {
  const output = execFileSync("npx", ["tsx", "e2e/setup/chat-company.ts"], { encoding: "utf8" });
  setup = JSON.parse(output.trim().split("\n").at(-1)!) as Setup;
});

const baseUrl = () => test.info().project.use.baseURL!;
const widgetOrigin = () => {
  const url = new URL(baseUrl());
  return `${url.protocol}//widget.${url.host}`;
};

/** Serves a plain page of the company at the test website, with the one line of the widget. */
async function website(page: Page) {
  const widget = widgetOrigin();
  await page.route(`${WEBSITE}/**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: { "content-security-policy": `default-src 'none'; script-src ${widget}; frame-src ${widget}` },
      body: `<!doctype html><html lang="en"><head><title>Bright Windows</title></head><body><h1>Bright Windows</h1><p>We clean windows.</p><script src="${widget}/widget.js?key=${setup.key}" defer></script></body></html>`,
    }),
  );
}

/** A page of the office, signed in. */
async function officePage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: baseUrl() });
  // Its prefix __Host- needs Secure and Path=/; Chromium refuses it with `url` on http.
  await context.addCookies([{ name: SESSION_COOKIE, value: setup.office, domain: new URL(baseUrl()).hostname, path: "/", secure: true }]);
  return context.newPage();
}

test("a visitor asks for a person, the office takes the conversation, and the reply reaches the chat", async ({ page, browser }) => {
  test.setTimeout(120_000);
  writeAnswers({ text: AI_ANSWER });

  await website(page);
  await page.goto(`${WEBSITE}/`);
  await page.getByRole("button", { name: "Chat with us" }).click();
  const chat = page.frameLocator(`iframe[src^="${widgetOrigin()}/frame"]`);
  await chat.getByLabel("Message").fill(QUESTION);
  await chat.getByRole("button", { name: "Send" }).click();

  // AI answers first, marked as written by AI.
  const answer = chat.locator(".message").filter({ hasText: AI_ANSWER });
  await expect(answer).toBeVisible({ timeout: AI_MS });
  await expect(answer.getByTitle("Written by AI")).toBeVisible();

  // The visitor asks for a person, and skips leaving a contact: the chat stays open for the answer.
  await chat.getByRole("button", { name: "Talk to a person" }).click();
  await expect(chat.getByText(/^A person from .+ has been asked\.$/)).toBeVisible();
  await expect(chat.getByText("How can we reach you?")).toBeVisible();
  await chat.getByRole("button", { name: "Skip" }).click();

  // The conversation waits in the inbox of the office; a person takes it and replies.
  const office = await officePage(browser);
  await office.goto(`/t/${setup.slug}/inbox`);
  // The company has this one conversation.
  await office.locator(`a[href^="/t/${setup.slug}/inbox/"]`).first().click();
  await expect(office.getByText(AI_ANSWER)).toBeVisible();
  await office.getByRole("button", { name: "Take conversation" }).click();
  await expect(office.getByText(`With ${setup.officeName}`).first()).toBeVisible();
  // AI answers for this company now, so the person can hand the conversation back (Tenant.aiAnswersNow, #686).
  await expect(office.getByRole("button", { name: "Return to AI" })).toBeEnabled();
  await office.getByLabel("Reply", { exact: true }).fill(REPLY);
  await office.getByRole("button", { name: "Send" }).click();
  await expect(office.getByRole("list", { name: "Inbox" }).getByText(REPLY)).toBeVisible();

  // The reply reaches the open chat with the first name of the person, without the AI badge.
  const reply = chat.locator(".message").filter({ hasText: REPLY });
  await expect(reply).toBeVisible({ timeout: LIVE_MS });
  await expect(reply.getByText(setup.officeName.split(" ")[0], { exact: true })).toBeVisible();
  await expect(reply.getByTitle("Written by AI")).toHaveCount(0);
});
