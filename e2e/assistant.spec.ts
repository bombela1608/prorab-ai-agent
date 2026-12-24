import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, reactStarted, signIn } from "./helpers";

// PILOT-F3.2 with the mock API (src/mocks/ai.ts): the owner turns AI on and off in one click, and saves its name, tone,
// hours and instructions. The agent of alpha stays in the mock between tests, so each test starts from the state it finds.

const PAGE = "/t/alpha/settings/assistant";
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
  });
}

test("the owner finds the assistant in the menu, and a specialist does not", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha");
  await page.getByRole("link", { name: "AI assistant" }).first().click();
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  await signIn(page, "Specialist", PAGE);
  await expect(page.getByText("This no longer exists, or you have no access.")).toBeVisible();
});
