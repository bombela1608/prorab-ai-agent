import { expect, test, type Page } from "@playwright/test";
import { DANA, expectNoAxeErrors, reactStarted, signIn } from "./helpers";

// The start page of the demo (PILOT-F10, #585) with the mock: from sign-in to the first page of each role, the
// question before a real login is signed out, the end of a demo session, and the demo switched off.

/** The header that makes the mock answer as if DEMO_ENABLED were false (MOCK_DEMO_OFF_HEADER in src/mocks/auth.ts). */
const DEMO_OFF = { "x-mock-demo-off": "1" };
/** The cookie of a mock session (MOCK_SESSION_COOKIE). */
const SESSION_COOKIE = "mock_session";
const WIDTHS = [1280, 390];
const PHONE_HEIGHT = 844;
const DESKTOP_HEIGHT = 900;

async function openDemo(page: Page) {
  await page.goto("/demo");
  await reactStarted(page);
  await expect(page.getByRole("heading", { name: "Try the demo", level: 1 })).toBeVisible();
}

/** A page of the demo company that the demo login may open, not "not found" and not sign-in. */
async function expectCompanyPage(page: Page, url: RegExp) {
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("This no longer exists, or you have no access.")).toHaveCount(0);
}

for (const width of WIDTHS) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: width < WIDTHS[0] ? PHONE_HEIGHT : DESKTOP_HEIGHT } });

    test("the demo opens from sign-in as the owner on the dashboard and as the specialist on My visits", async ({ page }) => {
      await page.goto("/account/sign-in");
      await page.getByRole("link", { name: "Try the demo" }).click();
      await expect(page).toHaveURL(/\/demo$/);
      await expect(page.getByText(/Bright Home Services is an invented company/)).toBeVisible();
      await expect(page.getByText(/nothing can be changed/)).toBeVisible();
      await expectNoAxeErrors(page);
      await reactStarted(page);
      await page.getByRole("button", { name: "Look as the owner" }).click();
      await expectCompanyPage(page, /\/t\/demo$/);

      // A demo session in the browser is replaced without a question: it is no real login.
      await openDemo(page);
      await page.getByRole("button", { name: "Look as the specialist" }).click();
      await expectCompanyPage(page, /\/t\/demo\/work$/);
      await expect(page.getByRole("heading", { name: "My visits", level: 1 })).toBeVisible();
    });

    test("a real login is never signed out without a question, and the chosen role stays", async ({ page }) => {
      await signIn(page, "Owner", "/t/alpha");
      await openDemo(page);
      await page.getByRole("button", { name: "Look as the specialist" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText(`You are signed in as ${DANA.email}. Sign out to open the demo. Your choice stays.`);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
      // Still signed in as the real login.
      await page.goto("/t/alpha");
      await expect(page).toHaveURL(/\/t\/alpha$/);

      await openDemo(page);
      await page.getByRole("button", { name: "Look as the specialist" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Sign out and open the demo" }).click();
      await expect(page).toHaveURL(/\/t\/demo\/work$/);
    });

    test("after the end of a demo session the page says so and starts it again", async ({ page, context }) => {
      await openDemo(page);
      await page.getByRole("button", { name: "Look as the owner" }).click();
      await expect(page).toHaveURL(/\/t\/demo$/);
      // The server forgets a session after 4 hours (src/mocks/auth-demo.test.ts). The browser keeps the cookie.
      const cookie = (await context.cookies()).find((entry) => entry.name === SESSION_COOKIE)!;
      await context.addCookies([{ ...cookie, value: "ended-session" }]);
      await page.goto("/t/demo/work");
      await expect(page).toHaveURL(/\/demo\?ended=1$/);
      await expect(page.getByText("The demo has ended")).toBeVisible();
      await reactStarted(page);
      await page.getByRole("button", { name: "Look as the owner" }).click();
      await expect(page).toHaveURL(/\/t\/demo$/);
    });

    test("a demo that is switched off says so and links to the sign-up", async ({ page }) => {
      await page.setExtraHTTPHeaders(DEMO_OFF);
      await page.goto("/account/sign-in");
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Try the demo" })).toHaveCount(0);
      await openDemo(page);
      await expect(page.getByText("The demo is not available now")).toBeVisible();
      await expect(page.getByRole("button", { name: /Look as/ })).toHaveCount(0);
      await expectNoAxeErrors(page);
      await page.getByRole("link", { name: "Create your company" }).click();
      await expect(page).toHaveURL(/\/account\/sign-up$/);
    });
  });
}
