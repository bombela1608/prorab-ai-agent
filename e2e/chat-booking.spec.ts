import { execFileSync } from "node:child_process";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { call, writeAnswers } from "./ai-answers";

// PILOT-I1, Done when 2, the part that runs against fakes now (#458): a visitor of the website of a company asks in the
// chat, AI answers with a card of a free time, the visitor books it, and the office finds the order and its visit in
// the calendar. One path in the widget, without a reload. The real server, its worker and the fake language model,
// whose answers e2e/ai-answers.ts writes (playwright.config.ts). The answers of a real model come with the 50 test
// conversations (Done when 1), which wait for the keys of the owner.

/** The name of the session cookie, as SESSION_COOKIE in src/modules/identity/rules.ts. */
const SESSION_COOKIE = "__Host-session";
/** The website of the test, as in e2e/setup/chat-company.ts. */
const WEBSITE = "http://localhost:4173";
/** How long the worker may take for the answer of AI: it runs about every second. */
const AI_MS = 30_000;
/** The free time that AI offers: tomorrow at 10:00 at the company, inside its hours of 08:00 to 18:00. */
const OFFERED_TIME = "10:00";
const ADDRESS = { line1: "1 Main St", city: "Chicago", region: "IL", postalCode: "60601" };
const VISITOR = { name: "Vera Visitor", phone: "+1 312 555 0101" };

interface Setup {
  slug: string;
  office: string;
  zone: string;
  serviceId: string;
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

/** The day in the zone, as YYYY-MM-DD, of an instant. */
const dayIn = (zone: string, instant: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(instant);

/** The instant of a local day and time in a zone. Hours on the hour, as zones move by whole hours here. */
function instantIn(zone: string, day: string, time: string): Date {
  const guess = new Date(`${day}T${time}:00Z`);
  const shown = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(guess);
  const [hours, minutes] = shown.split(":").map(Number);
  const [wantHours, wantMinutes] = time.split(":").map(Number);
  let difference = (hours - wantHours) * 60 + (minutes - wantMinutes);
  if (difference > 12 * 60) difference -= 24 * 60;
  if (difference < -12 * 60) difference += 24 * 60;
  return new Date(guess.getTime() - difference * 60_000);
}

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

test("a visitor asks in the chat, books the time that AI offers, and the office sees the visit @release-gate", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const tomorrow = dayIn(setup.zone, new Date(Date.now() + 24 * 60 * 60_000));
  const startsAt = instantIn(setup.zone, tomorrow, OFFERED_TIME);

  // AI finds the service and a free time, holds it at the visitor's address, and answers with the card.
  writeAnswers(
    { toolCalls: [call("find_services", { search: "window" })] },
    { toolCalls: [call("find_times", { serviceIds: [setup.serviceId], from: tomorrow, to: tomorrow })] },
    { toolCalls: [call("propose_booking", { serviceIds: [setup.serviceId], startsAt: startsAt.toISOString(), address: ADDRESS })] },
    { text: "Here is your card. Press the button to book." },
  );

  await website(page);
  await page.goto(`${WEBSITE}/`);
  await page.getByRole("button", { name: "Chat with us" }).click();
  const chat = page.frameLocator(`iframe[src^="${widgetOrigin()}/frame"]`);
  await chat.getByLabel("Message").fill("Can you clean my windows tomorrow morning? I live at 1 Main St, Chicago, IL 60601.");
  await chat.getByRole("button", { name: "Send" }).click();

  await expect(chat.getByText("Here is your card.")).toBeVisible({ timeout: AI_MS });
  const card = chat.locator("form.card");
  await expect(card.getByText("Window cleaning")).toBeVisible();
  await expect(card.getByText("1 Main St, Chicago, IL 60601")).toBeVisible();
  await expect(card.getByText("From $120.00")).toBeVisible();

  // The card asks for what AI does not know yet, and books exactly what it shows.
  await card.getByLabel("Name").fill(VISITOR.name);
  await card.getByLabel("Phone").fill(VISITOR.phone);
  await card.getByRole("button", { name: "Book this time" }).click();
  const booked = chat.getByText(/^Booked · SO-\d+$/);
  await expect(booked).toBeVisible();
  const orderNumber = (await booked.textContent())!.split("· ")[1];

  // The office finds the order, confirmed, and its visit in the calendar of tomorrow.
  const office = await officePage(browser);
  await office.goto(`/t/${setup.slug}/orders?search=${encodeURIComponent(orderNumber)}`);
  await expect(office.getByRole("row").filter({ hasText: orderNumber }).filter({ hasText: VISITOR.name })).toBeVisible();
  await office.goto(`/t/${setup.slug}/calendar?day=${tomorrow}`);
  await expect(office.getByRole("button", { name: new RegExp(`^${OFFERED_TIME}–\\d\\d:\\d\\d · ${VISITOR.name} · Window cleaning · Scheduled$`) })).toBeVisible();
});
