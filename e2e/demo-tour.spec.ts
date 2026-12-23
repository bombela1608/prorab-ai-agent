import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, reactStarted } from "./helpers";

// The tours of the demo (PILOT-F11, #F11) with the mock: the office tour of the owner and the phone tour of the
// specialist, step by step with the keyboard, at 1280 and 390 px. Each step must find its element on its page, and a
// step without it fails with its number. The last step of each tour opens the other one; "Show me around" starts again.

const WIDTHS = [1280, 390];
const PHONE_HEIGHT = 844;
const DESKTOP_HEIGHT = 900;

const MESSAGES = JSON.parse(readFileSync("src/messages/en.json", "utf8")) as { tour: Record<string, Record<string, { title: string }>> };

/** The steps of each tour in order: the key of its texts, the `data-tour` of its element and its page. */
const OFFICE = [
  { key: "numbers", target: "dashboard-numbers", url: /\/t\/demo$/ },
  { key: "inbox", target: "conversation", url: /\/t\/demo\/inbox\/[^/]+$/ },
  { key: "leads", target: "lead-stages", url: /\/t\/demo\/leads$/ },
  { key: "quote", target: "quote-lines", url: /\/t\/demo\/quotes\/[^/]+$/ },
  { key: "order", target: "order-steps", url: /\/t\/demo\/orders\/[^/]+$/ },
  { key: "calendar", target: "calendar", url: /\/t\/demo\/calendar$/ },
  { key: "invoice", target: "invoice-money", url: /\/t\/demo\/invoices\/[^/]+$/ },
  { key: "payments", target: "payments-list", url: /\/t\/demo\/payments$/ },
  { key: "customer", target: "customer-history", url: /\/t\/demo\/customers\/[^/]+$/ },
  { key: "end", target: "demo-banner", url: /\/t\/demo\/customers\/[^/]+$/ },
];
const PHONE = [
  { key: "visits", target: "work-visits", url: /\/t\/demo\/work$/ },
  { key: "nextStep", target: "visit-next-step", url: /\/t\/demo\/work\/[^/]+$/ },
  { key: "offline", target: "visit-steps", url: /\/t\/demo\/work\/[^/]+$/ },
  { key: "extras", target: "visit-extras", url: /\/t\/demo\/work\/[^/]+$/ },
  { key: "end", target: "demo-banner", url: /\/t\/demo\/work\/[^/]+$/ },
];

type Name = "office" | "phone";

/** Walks the tour from step 1 to the last with Tab and Enter; checks each page, box and element. */
async function walk(page: Page, name: Name, steps: typeof OFFICE) {
  for (const [index, step] of steps.entries()) {
    const number = index + 1;
    const title = MESSAGES.tour[name][step.key].title;
    await test.step(`${name} tour, step ${number}: ${title}`, async () => {
      await expect(page, `step ${number} opens its page`).toHaveURL(step.url);
      const box = page.getByRole("dialog", { name: title });
      await expect(box, `step ${number} shows its box`).toBeVisible();
      await expect(box, `step ${number} shows its box on the screen`).toBeInViewport({ ratio: 1 });
      await expect(box).toContainText(`${number} of ${steps.length}`);
      await expect(page.locator(`[data-tour="${step.target}"]`).first(), `step ${number} finds its element "${step.target}"`).toBeVisible();
      await expect(page.locator("[data-tour-spotlight]"), `step ${number} lights its element`).toHaveCount(1);
      // The top of the element is not hidden under the sticky top bar once the page has scrolled to it (#668 on a phone).
      await expect
        .poll(
          () =>
            page.locator(`[data-tour="${step.target}"]`).first().evaluate((element) => {
              const bar = document.querySelector("[data-top-bar]")!.getBoundingClientRect();
              return Math.round(element.getBoundingClientRect().top - bar.bottom);
            }),
          { message: `step ${number} keeps the top of its element below the top bar` },
        )
        .toBeGreaterThanOrEqual(0);
      // Focus is in the box, so the keyboard follows the tour.
      await expect(box).toBeFocused();
      if (number < steps.length) {
        await box.getByRole("button", { name: "Next" }).focus();
        await page.keyboard.press("Enter");
      }
    });
  }
}

async function start(page: Page, role: "owner" | "specialist") {
  await page.goto("/demo");
  await reactStarted(page);
  await page.getByRole("button", { name: role === "owner" ? "Look as the owner" : "Look as the specialist" }).click();
}

for (const width of WIDTHS) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: width < WIDTHS[0] ? PHONE_HEIGHT : DESKTOP_HEIGHT } });

    test("the owner walks the office tour, then takes the phone tour from its last step", async ({ page }) => {
      test.setTimeout(180_000);
      await start(page, "owner");
      await expect(page.getByRole("dialog", { name: MESSAGES.tour.office.numbers.title })).toBeVisible();
      await expectNoAxeErrors(page);
      await walk(page, "office", OFFICE);

      await page.getByRole("dialog").getByRole("button", { name: "Take the phone tour" }).click();
      await expect(page).toHaveURL(/\/t\/demo\/work$/);
      await walk(page, "phone", PHONE);
      await expectNoAxeErrors(page);
      await expect(page.getByRole("dialog").getByRole("button", { name: "Take the office tour" })).toBeVisible();
    });

    test("the specialist walks the phone tour; Escape ends it and Show me around starts it again", async ({ page }) => {
      test.setTimeout(120_000);
      await start(page, "specialist");
      await walk(page, "phone", PHONE);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      // Ended stays ended after a reload.
      await page.reload();
      await reactStarted(page);
      await expect(page.getByRole("button", { name: "Show me around" })).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);

      await page.getByRole("button", { name: "Show me around" }).click();
      await expect(page.getByRole("dialog", { name: MESSAGES.tour.phone.visits.title })).toBeVisible();
      await expect(page).toHaveURL(/\/t\/demo\/work$/);
    });

    test("Back returns to the step before and its page, and a reload keeps the step", async ({ page }) => {
      await start(page, "owner");
      const box = page.getByRole("dialog");
      await box.getByRole("button", { name: "Next" }).click({ timeout: 10_000 });
      await expect(page.getByRole("dialog", { name: MESSAGES.tour.office.inbox.title })).toBeVisible();
      await page.reload();
      await expect(page.getByRole("dialog", { name: MESSAGES.tour.office.inbox.title })).toBeVisible();
      await page.getByRole("dialog").getByRole("button", { name: "Back" }).click({ timeout: 10_000 });
      await expect(page).toHaveURL(/\/t\/demo$/);
      await expect(page.getByRole("dialog", { name: MESSAGES.tour.office.numbers.title })).toBeVisible();
    });
  });
}

test("a real company shows no tour and no Show me around", async ({ page }) => {
  await page.goto("/demo");
  await reactStarted(page);
  await page.getByRole("button", { name: "Look as the owner" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  // The tour of the demo is no part of other companies, even with a tour kept in this tab.
  const { signIn } = await import("./helpers");
  await signIn(page, "Owner", "/t/alpha");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show me around" })).toHaveCount(0);
});
