import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, scrollsSideways, signIn, signInWithPassword } from "./helpers";

// MVP-F1: the frame of the staff app, with the mock API (MOCK_API=1).

test("without a session, sign-in opens and leads back to the same page", async ({ page }) => {
  await page.goto("/t/alpha/team/employees?search=dina");
  await expect(page).toHaveURL(/\/account\/sign-in\?next=%2Ft%2Falpha%2Fteam%2Femployees%3Fsearch%3Ddina$/);
  await signInWithPassword(page);
  await expect(page).toHaveURL(/\/t\/alpha\/team\/employees\?search=dina$/);
  await expect(page.getByRole("button", { name: "Dina Roy" }).first()).toBeVisible();
});

test("sign-in never leads to another site", async ({ page }) => {
  await page.goto("/mock/sign-in?next=//evil.example/steal");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/t\/alpha$/);

  await page.context().clearCookies();
  await page.goto("/account/sign-in?next=//evil.example/steal");
  await signInWithPassword(page);
  await expect(page).toHaveURL(/\/account\/companies\?start=1$/);
});

test("the menu shows only pages that exist and that the role may open", async ({ page }) => {
  await signIn(page, "Owner");
  const menu = page.getByRole("navigation", { name: "Main menu" });
  await expect(menu.getByRole("link", { name: "Employees" })).toHaveAttribute("aria-current", "page");
  // Issue #26: only the page's own entry is current, not the dashboard, whose link is a part of every address.
  await expect(menu.locator('[aria-current="page"]')).toHaveCount(1);
  // The entry of the inbox ends with the number of waiting conversations (PILOT-F2).
  await expect(menu.getByRole("link")).toHaveText(["Dashboard", /^Inbox/, "Calendar", "My visits", "Tasks", "Leads", "Quotes", "Orders", "Customers", "Services", "Invoices", "Payments", "Employees", "Members", "Time off", "Shifts", "Locations", "Tax", "Knowledge", "AI assistant", "Website chat", "Brand", "Channels"]);
  await expect(menu.getByText("Team")).toBeVisible();
  await expect(menu.getByText("Settings")).toBeVisible();

  await page.context().clearCookies();
  await signIn(page, "Finance", "/t/alpha");
  // Finance may not read employees or change settings; it starts on its own first page, Invoices (MVP-F9).
  await expect(page).toHaveURL(/\/t\/alpha\/invoices/);
  await expect(menu.getByRole("link")).toHaveText(["Dashboard", "Tasks", "Leads", "Quotes", "Orders", "Customers", "Services", "Invoices", "Payments"]);
  await page.goto("/t/alpha/team/employees");
  await expect(page.getByText("This no longer exists, or you have no access.")).toBeVisible();
});

test("an address that is no page keeps the menu and leads back to the dashboard (#258)", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha");
  await page.goto("/t/alpha/dashboard");
  await expect(page.getByText("This no longer exists, or you have no access.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main menu" }).getByRole("link", { name: "Dashboard" })).toBeVisible();
  await page.getByRole("link", { name: "Back to the dashboard" }).click();
  await expect(page).toHaveURL(/\/t\/alpha$/);
});

test("a role starts on its own first page, or on the start page while that is not built", async ({ page }) => {
  // HR starts on the calendar of MVP-F7.
  await signIn(page, "HR", "/t/alpha");
  await expect(page).toHaveURL(/\/t\/alpha\/calendar$/);
  await expect(page.getByRole("heading", { name: "Calendar", level: 1 })).toBeVisible();

  // A specialist starts on My visits of MVP-F8.
  await page.context().clearCookies();
  await signIn(page, "Specialist", "/t/alpha");
  await expect(page).toHaveURL(/\/t\/alpha\/work$/);
  await expect(page.getByRole("heading", { name: "My visits", level: 1 })).toBeVisible();
});

test("another company's address shows not found", async ({ page }) => {
  await signIn(page, "Owner");
  const answer = await page.goto("/t/gamma/team/employees");
  expect(answer?.status()).toBe(404);
});

test("the top bar switches between companies and has the person's menu", async ({ page }) => {
  await signIn(page, "Owner");
  await page.getByRole("button", { name: /Switch company/ }).click();
  await page.getByRole("menuitem", { name: "Beta Cleaning Co" }).click();
  await expect(page).toHaveURL(/\/t\/beta$/);
  // Beta has not been set up yet, so its owner sees the steps.
  await expect(page.getByRole("heading", { name: "Get started" })).toBeVisible();
  // Switching loads the other company's page anew; its menus react once React has started.
  await page.waitForLoadState("networkidle");

  await page.getByRole("button", { name: "Menu of Dana Brooks" }).click();
  await expect(page.getByRole("menuitem", { name: "My account" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/account\/sign-in$/);
  await page.goto("/t/alpha/team/employees");
  await expect(page).toHaveURL(/\/account\/sign-in/);
});

test("sign out works also when the storage of the browser fails, as in a private window", async ({ page }) => {
  // The steps kept on the device cannot be read or deleted; signing out must not depend on them.
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", { get: () => { throw new DOMException("The storage is blocked.", "SecurityError"); } });
  });
  await signIn(page, "Specialist", "/t/alpha/work");
  await page.getByRole("button", { name: /^Menu of / }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/account\/sign-in/);
});

for (const width of [320, 768, 1280]) {
  test(`the frame works at ${width} px without sideways scrolling and without axe errors`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await signIn(page, "Owner");
    await expect(page.getByRole("heading", { name: "Employees", level: 1 })).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);
    if (width < 1024) {
      await page.getByRole("button", { name: "Open menu" }).click();
      const menu = page.getByRole("dialog").getByRole("navigation", { name: "Main menu" });
      await expect(menu.getByRole("link", { name: "Employees" })).toBeVisible();
      await expectNoAxeErrors(page);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    } else {
      await expect(page.getByRole("navigation", { name: "Main menu" })).toBeVisible();
    }
    await expectNoAxeErrors(page);
  });
}

test("the frame works with the keyboard alone", async ({ page }) => {
  await signIn(page, "Owner");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Add employee" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Add employee" })).toBeVisible();
  await expect(page.getByLabel("Full name")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add employee" })).toBeFocused();
});

// #174 item 2: the layout loads the waiting count once, and moving between pages does not load the layout again.
test("the waiting count of the inbox in the menu follows new conversations when moving to another page", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/customers");
  const menu = page.getByRole("navigation", { name: "Main menu" });
  const badge = menu.getByText(/^\d+ waiting$/);
  // No badge when nobody waits.
  const waiting = async () => ((await badge.count()) === 0 ? 0 : Number((await badge.textContent())!.replace(/\D/g, "")));
  const before = await waiting();
  // Other tests may take or close their own conversations meanwhile, so three new ones show at least one more.
  for (let index = 0; index < 3; index++) expect((await page.request.post("/mock/conversations", { data: { kind: "waiting" } })).ok()).toBe(true);
  await menu.getByRole("link", { name: "Orders" }).click();
  await expect(page).toHaveURL(/\/t\/alpha\/orders$/);
  await expect.poll(waiting).toBeGreaterThanOrEqual(before + 1);
});
