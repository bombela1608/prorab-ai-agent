import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F3.3, the website settings of the assistant, with the mock API: the code with a Copy button and its check, and
// the form of allowed websites, greeting and color. The mock widget of alpha has the key wk_mock and was seen an hour ago.

const WEBSITE = "/t/alpha/settings/assistant/website";
const CODE = /<script src="https?:\/\/widget\.[^"]+\/widget\.js\?key=wk_mock" defer><\/script>/;

test.describe.configure({ mode: "serial" });

for (const width of [1280, 390]) {
  test(`the owner copies the code for the website and sees that the chat was seen, at ${width} px`, async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "Owner", WEBSITE);
    await expect(page.getByRole("heading", { name: "Website chat", level: 1 })).toBeVisible();
    const code = page.getByRole("region", { name: "Code for your website" });
    await expect(code.getByText(CODE)).toBeVisible();
    await expect(code.getByText("Seen on a website")).toBeVisible();
    await code.getByRole("button", { name: "Copy code" }).click();
    await expect(page.getByText("Code copied.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(CODE);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expectNoAxeErrors(page);
  });
}

test("the owner sets the allowed websites and the greeting, and a wrong website is named", async ({ page }) => {
  await signIn(page, "Owner", WEBSITE);
  const websites = page.getByLabel("Allowed websites");
  await websites.fill("https://www.example.com\nexample.com/contact");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("example.com/contact is not a website. Enter it as https://www.example.com.")).toBeVisible();
  await websites.fill("https://www.example.com\nhttps://shop.example.com");
  const greeting = `Hello from the shop ${Date.now()}`;
  await page.getByLabel("Greeting").fill(greeting);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Website chat saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Greeting")).toHaveValue(greeting);
  await expect(page.getByLabel("Allowed websites")).toHaveValue("https://www.example.com\nhttps://shop.example.com");
});

test("a person who may not read channels does not reach the page", async ({ page }) => {
  await signIn(page, "Finance", WEBSITE);
  await expect(page.getByRole("heading", { name: "Website chat", level: 1 })).toHaveCount(0);
});
