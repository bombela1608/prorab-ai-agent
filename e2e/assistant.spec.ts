import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, reactStarted, signIn } from "./helpers";

// PILOT-F3.2 with the mock API (src/mocks/ai.ts): the owner turns AI on and off in one click, and saves its name, tone,
// hours and instructions. The agent of alpha stays in the mock between tests, so each test starts from the state it finds.
// PILOT-F3.4: beta, a company without services or documents, sees the list before AI is switched on.
// PILOT-F3.7: the results of the last 7 days from aiResults; beta has no conversations.
// PILOT-F3.6: the test chat answers with the unsaved form, from the services and documents of alpha, and books nothing.

const PAGE = "/t/alpha/settings/assistant";
const BETA_PAGE = "/t/beta/settings/assistant";
const WIDTHS = [1280, 390];
const PHONE_HEIGHT = 844;
const DESKTOP_HEIGHT = 900;

async function openAssistant(page: Page) {
  await page.goto(PAGE);
  await reactStarted(page);
  await expect(page.getByRole("heading", { level: 1, name: "AI assistant" })).toBeVisible();
}

for (const width of WIDTHS) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: width < WIDTHS[0] ? PHONE_HEIGHT : DESKTOP_HEIGHT } });

    test("the owner turns AI off in one click, and the page says where running conversations go", async ({ page }) => {
      await signIn(page, "Owner", PAGE);
      await reactStarted(page);
      if (await page.getByRole("button", { name: "Turn on AI" }).isVisible()) {
        await page.getByRole("button", { name: "Turn on AI" }).click();
      }
      await expect(page.getByRole("heading", { name: "AI is on" })).toBeVisible();
      await openAssistant(page);
      await expect(page.getByRole("heading", { name: "AI is on" })).toBeVisible();
      await expectNoAxeErrors(page);

      await page.getByRole("button", { name: "Turn off AI" }).click();
      await expect(page.getByRole("heading", { name: "AI is off" })).toBeVisible();
      await expect(page.getByText(/^AI is off\. (\d+ running conversations? goe?s? to people, and so do new ones|New conversations go to people)\.$/)).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await openAssistant(page);
      await expect(page.getByRole("heading", { name: "AI is off" })).toBeVisible();
    });

    test("the owner saves the name, tone, own hours and instructions", async ({ page }) => {
      const name = `Mia ${width}`;
      await signIn(page, "Owner", PAGE);
      await reactStarted(page);
      await page.getByLabel("Name").fill(name);
      await page.getByLabel("Tone").selectOption("Formal");
      await page.getByLabel(/^Hours/).selectOption("Own times");
      await expect(page.getByRole("group", { name: "Own times" })).toBeVisible();
      await page.getByLabel("Instructions").fill("Ask for the address before you offer a time.");
      await page.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("The assistant is saved.")).toBeVisible();

      await openAssistant(page);
      await expect(page.getByLabel("Name")).toHaveValue(name);
      await expect(page.getByLabel("Tone")).toHaveValue("formal");
      await expect(page.getByLabel(/^Hours/)).toHaveValue("own");
      await expect(page.getByRole("group", { name: "Own times" })).toBeVisible();
      await expect(page.getByLabel("Instructions")).toHaveValue("Ask for the address before you offer a time.");

      await page.getByLabel(/^Hours/).selectOption("Always");
      await page.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("The assistant is saved.")).toBeVisible();
      await openAssistant(page);
      await expect(page.getByLabel(/^Hours/)).toHaveValue("always");
    });

    test("a company without services or documents sees what is missing, and can turn AI on anyway", async ({ page }) => {
      await signIn(page, "Owner", BETA_PAGE);
      await reactStarted(page);
      // A run that stopped in the middle may have left AI on.
      if (await page.getByRole("button", { name: "Turn off AI" }).isVisible()) {
        await page.getByRole("button", { name: "Turn off AI" }).click();
        await expect(page.getByRole("heading", { name: "AI is off" })).toBeVisible();
        await page.goto(BETA_PAGE);
        await reactStarted(page);
      }
      const list = page.getByRole("region", { name: "Before you turn on AI" });
      await expect(list).toBeVisible();
      await expect(list.getByText("Add the services you offer, each with its price.")).toBeVisible();
      await expect(list.getByText("Your opening hours are set.")).toBeVisible();
      await expect(list.getByRole("link", { name: "Open knowledge" })).toHaveAttribute("href", "/t/beta/settings/knowledge");
      await expectNoAxeErrors(page);

      await page.getByRole("button", { name: "Turn on AI" }).click();
      const dialog = page.getByRole("dialog", { name: "Turn on AI with something missing?" });
      await expect(dialog.getByText(/until you add: services with prices, where each service happens, a document or instructions\.$/)).toBeVisible();
      await expectNoAxeErrors(page);
      await dialog.getByRole("button", { name: "Turn on anyway" }).click();
      await expect(page.getByRole("heading", { name: "AI is on" })).toBeVisible();
      await expect(list).toHaveCount(0);

      // Off again, as the company was: the list is back.
      await page.getByRole("button", { name: "Turn off AI" }).click();
      await expect(page.getByRole("heading", { name: "AI is off" })).toBeVisible();
      await page.goto(BETA_PAGE);
      await reactStarted(page);
      await expect(list).toBeVisible();
      await list.getByRole("link", { name: "Open services" }).first().click();
      await expect(page).toHaveURL(/\/t\/beta\/services$/);
    });

    test("the page shows the conversations of the last 7 days and how many AI solved alone", async ({ page }) => {
      await signIn(page, "Owner", PAGE);
      await reactStarted(page);
      const results = page.getByRole("region", { name: "Last 7 days" });
      // Other specs add conversations to the mock, so the numbers are read, not fixed.
      const conversations = Number(await results.getByText(/^\d+$/).first().textContent());
      expect(conversations).toBeGreaterThanOrEqual(4);
      await expect(results.getByText("Solved by AI alone")).toBeVisible();
      await expect(results.getByText(/^\d+% of the conversations$/)).toBeVisible();
      await expectNoAxeErrors(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

      await signIn(page, "Owner", BETA_PAGE);
      await reactStarted(page);
      await expect(page.getByRole("region", { name: "Last 7 days" }).getByText("No conversations in the last 7 days.")).toBeVisible();
    });

    test("the test chat answers with the unsaved settings, names the price of a service and shows the card with Test", async ({ page }) => {
      await signIn(page, "Owner", PAGE);
      await reactStarted(page);
      const saved = await page.getByLabel(/^Name/).inputValue();
      await page.getByLabel(/^Name/).fill("Dina");
      await page.getByLabel(/^Tone/).selectOption("Formal");
      const chat = page.getByRole("region", { name: "Test chat" });
      await chat.getByLabel("Question of a customer").fill("How much is drain cleaning?");
      await chat.getByRole("button", { name: "Send" }).click();
      const messages = chat.getByRole("list", { name: "Messages of the test chat" });
      await expect(messages.getByText("Good day. I am Dina. Drain cleaning costs $140.00. Please check the time below and confirm.")).toBeVisible();
      const card = messages.getByRole("region", { name: "Booking card" });
      await expect(card.getByText("Drain cleaning")).toBeVisible();
      await expect(card.getByText("$140.00")).toBeVisible();
      await expect(card.getByText("Test", { exact: true })).toBeVisible();
      await expect(card.getByRole("button")).toHaveCount(0);
      await expectNoAxeErrors(page);

      await chat.getByLabel("Question of a customer").fill("Is there a warranty on the repair?");
      await chat.getByRole("button", { name: "Send" }).click();
      await expect(messages.getByText("Good day. Every repair has a warranty of 12 months on parts and work.")).toBeVisible();
      await expect(messages.getByText("Sources: Warranty policy")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

      // Nothing was saved: the form comes back as it was.
      await openAssistant(page);
      await expect(page.getByLabel(/^Name/)).toHaveValue(saved);
    });
  });
}

test("the owner finds the assistant in the menu, and a specialist does not", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha");
  await page.getByRole("link", { name: "AI assistant" }).first().click();
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  await signIn(page, "Specialist", PAGE);
  await expect(page.getByText("This no longer exists, or you have no access.")).toBeVisible();
});
