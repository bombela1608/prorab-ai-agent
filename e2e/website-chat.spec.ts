import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F3.3, with the mock API (src/mocks/conversations.ts): the website chat of alpha shows its line of code with
// Copy and that it was seen on a website lately; a website that is not https is refused before sending; a company
// without a widget makes one and then gets its code.

const PAGE = "/settings/assistant/website";

test("the owner copies the code for the website and sees that the chat was seen there", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page, "Owner", `/t/alpha${PAGE}`);
  await expect(page.getByRole("heading", { level: 1, name: "Website chat" })).toBeVisible();
  const code = page.getByRole("region", { name: "Code for your website" });
  await expect(code.locator("code")).toHaveText(/^<script src="https?:\/\/[^"]+\/widget\.js\?key=wk_mock" defer><\/script>$/);
  await expect(code.getByText("Seen on your website")).toBeVisible();
  await code.getByRole("button", { name: "Copy code" }).click();
  await expect(page.getByText("The code is copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/widget\.js\?key=wk_mock/);
  await expectNoAxeErrors(page);
});

test("a website that is not https is refused, and the settings save", async ({ page }) => {
  await signIn(page, "Owner", `/t/alpha${PAGE}`);
  const websites = page.getByLabel("Allowed websites");
  await websites.fill("https://www.alpha-plumbing.example\nwww.alpha.example");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("www.alpha.example is not a website as https://www.example.com.")).toBeVisible();
  await websites.fill("https://www.alpha-plumbing.example\nhttps://shop.alpha.example");
  await page.getByLabel("Greeting").fill("Hi! Ask us about a repair.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The website chat is saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Allowed websites")).toHaveValue("https://www.alpha-plumbing.example\nhttps://shop.alpha.example");
});

test("a company without a widget gets its code after the first save, not seen yet", async ({ page }) => {
  await signIn(page, "Owner", `/t/beta${PAGE}`);
  await expect(page.getByText("No code yet")).toBeVisible();
  await page.getByLabel("Allowed websites").fill("https://www.beta.example");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The website chat is saved.")).toBeVisible();
  const code = page.getByRole("region", { name: "Code for your website" });
  await expect(code.locator("code")).toHaveText(/widget\.js\?key=wk_/);
  await expect(code.getByText("Not seen yet")).toBeVisible();
});
