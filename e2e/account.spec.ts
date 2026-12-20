import { expect, test, type Page } from "@playwright/test";
import { DANA, expectNoAxeErrors, fillCompanyAddress, scrollsSideways, signInWithPassword } from "./helpers";

// MVP-F2: sign-up and sign-in, with the mock API (MOCK_API=1). Links come from the mailbox of the mock.

const PASSWORD = "a long enough password";

const uniqueEmail = (name: string) => `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@company.example`;

/** Opens the newest link sent to an address, from /mock/mailbox. */
async function openLink(page: Page, email: string) {
  await page.goto("/mock/mailbox");
  await page.getByRole("listitem").filter({ hasText: email }).first().getByRole("link", { name: "Open the link" }).click();
  await page.waitForURL(/\/account\/(verify|reset)\//);
}

async function signUp(page: Page, email: string, fullName = "Anna Lopez") {
  await page.goto("/account/sign-up");
  await page.getByLabel("Full name").fill(fullName);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByLabel(/I accept the terms/).check();
  await page.getByRole("button", { name: "Create login" }).click();
  await expect(page).toHaveURL(/\/account\/check-email\?email=/);
}

/** A new login with a confirmed email, signed in, without a company. */
async function newLogin(page: Page, name: string) {
  const email = uniqueEmail(name);
  await signUp(page, email);
  await openLink(page, email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Confirm email" }).click();
  await expect(page).toHaveURL(/\/account\/companies\/new$/);
  return email;
}

test("an owner creates a login and a company in two short forms", async ({ page }) => {
  const email = uniqueEmail("owner");
  await page.goto("/account/sign-up");
  // Password rules are shown before typing.
  await expect(page.getByText("12 to 128 characters.")).toBeVisible();
  await expectNoAxeErrors(page);
  await page.getByRole("button", { name: "Create login" }).click();
  await expect(page.getByText("Accept the terms to go on.")).toBeVisible();

  await signUp(page, email);
  await expect(page.getByText(`We sent a link to ${email}. It works for 24 hours.`)).toBeVisible();
  await expect(page.getByRole("button", { name: /Send again \(\d+ s\)/ })).toBeDisabled();
  await expectNoAxeErrors(page);

  await openLink(page, email);
  // Opening the link changes nothing; the button confirms.
  await expect(page.getByRole("heading", { name: "Confirm your email" })).toBeVisible();
  await expectNoAxeErrors(page);
  // The link of a sign-up asks for the password of that sign-up.
  await page.getByRole("button", { name: "Confirm email" }).click();
  await expect(page.getByText("Fill this in.")).toBeVisible();
  await page.getByLabel("Password").fill("not the password of this sign-up");
  await page.getByRole("button", { name: "Confirm email" }).click();
  await expect(page.getByText("This is not the password of this sign-up.", { exact: false })).toBeVisible();
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Confirm email" }).click();

  await expect(page).toHaveURL(/\/account\/companies\/new$/);
  await expect(page.getByLabel("Country")).toHaveValue("US");
  await expect(page.getByLabel("Currency")).toHaveValue("USD");
  await expect(page.getByLabel("Time zone")).not.toHaveValue("");
  await expect(page.getByText("Name, country and currency can later be changed only by our support.")).toBeVisible();
  await expect(page.getByRole("link", { name: "terms" })).toHaveAttribute("href", "/terms");
  await expectNoAxeErrors(page);

  const name = `Bright Home ${Date.now()}`;
  await page.getByLabel("Company name").fill(name);
  await expect(page.getByLabel("Web address")).toHaveValue(/^bright-home-\d+$/);
  await expect(page.getByText(/^bright-home-\d+ is free\.$/)).toBeVisible();
  await page.getByLabel("Industry").selectOption("service_and_maintenance");
  // Creating the company asks for its address, and refuses it empty.
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page.getByLabel("Street and number")).toHaveAttribute("aria-invalid", "true");
  await fillCompanyAddress(page);
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page).toHaveURL(/\/t\/bright-home-\d+(\/|$)/);
  await expect(page.getByText(name).first()).toBeVisible();

  // Signing in again with one company opens it.
  await page.context().clearCookies();
  await page.goto("/account/sign-in");
  await signInWithPassword(page, email, PASSWORD);
  await expect(page).toHaveURL(/\/t\/bright-home-\d+(\/|$)/);
});

test("the company form shows a taken address and refuses it", async ({ page }) => {
  await newLogin(page, "taken");
  await page.getByLabel("Company name").fill("Alpha");
  await expect(page.getByText("alpha is taken.")).toBeVisible();
  await page.getByLabel("Web address").fill("www");
  await expect(page.getByText("www is kept for our own use.")).toBeVisible();
  await page.getByLabel("Web address").fill("alpha");
  await page.getByLabel("Industry").selectOption("retail");
  await fillCompanyAddress(page);
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page.getByText("This is already in use. Choose another one.")).toBeVisible();
  await expect(page).toHaveURL(/\/account\/companies\/new$/);
});

test("an answer of sign-in that is not ours shows an error instead of a button busy for ever", async ({ page }) => {
  // A proxy or a captive portal answers 200 with a page of its own.
  await page.route("**/auth/sign-in", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<html><body>Please log in to the Wi-Fi</body></html>" }));
  await page.goto("/account/sign-in");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Email").fill("someone@example.com");
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Something went wrong", { exact: false }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in" })).not.toHaveAttribute("aria-busy", "true");
});

test("a check of the address that fails does not say Checking for ever", async ({ page }) => {
  await newLogin(page, "check-fails");
  await page.route("**/account/graphql", (route) =>
    route.request().postDataJSON()?.operationName === "SlugAvailable" ? route.fulfill({ status: 503, body: "" }) : route.continue(),
  );
  const asked = page.waitForResponse((response) => response.request().postDataJSON()?.operationName === "SlugAvailable" && response.request().postDataJSON()?.variables?.slug === "gamma-glass");
  await page.getByLabel("Company name").fill("Gamma Glass");
  await page.getByLabel("Web address").fill("gamma-glass");
  await asked;
  // The check failed, and the line goes away: Create checks the address again.
  await expect(page.getByText("Checking gamma-glass…")).toHaveCount(0);
  await expect(page.getByText(/gamma-glass is (free|taken)\./)).toHaveCount(0);
});

test("a wrong sign-in says the same for unknown emails and waits after too many attempts", async ({ page }) => {
  const email = uniqueEmail("nobody");
  await page.goto("/account/sign-in");
  await expectNoAxeErrors(page);
  await signInWithPassword(page, DANA.email, "wrong password!");
  const wrong = page.getByText("The email or the password is wrong.");
  await expect(wrong).toBeVisible();
  await signInWithPassword(page, email, "wrong password!");
  await expect(wrong).toBeVisible();
  for (let attempt = 2; attempt <= 5; attempt += 1) {
    await signInWithPassword(page, email, "wrong password!");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
  }
  await signInWithPassword(page, email, "wrong password!");
  await expect(page.getByText(/^Too many attempts\. Try again in 1[45] min\.$/)).toBeVisible();
});

test("signing in before confirming offers a new link", async ({ page }) => {
  const email = uniqueEmail("unconfirmed");
  const other = uniqueEmail("unconfirmed-other");
  await signUp(page, email);
  await signUp(page, other);
  await page.goto("/account/sign-in");
  await signInWithPassword(page, email, PASSWORD);
  await expect(page.getByText("Your email is not confirmed yet.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Send the link again" }).click();
  await expect(page.getByText(`We sent a new link to ${email}.`)).toBeVisible();

  // Another unconfirmed email on the same form is not told that a link went to it (#169).
  await signInWithPassword(page, other, PASSWORD);
  await expect(page.getByRole("button", { name: "Send the link again" })).toBeVisible();
  await expect(page.getByText(`We sent a new link to ${other}.`)).toHaveCount(0);
});

test("forgot password answers the same for every email, and the link sets a new password once", async ({ page }) => {
  const email = await newLogin(page, "forgot");
  await page.context().clearCookies();
  const sent = "If there is a login for this email, a link is on its way. It works for 1 hour.";
  for (const address of [uniqueEmail("unknown"), email]) {
    await page.goto("/account/forgot");
    await page.getByLabel("Email").fill(address);
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByText(sent)).toBeVisible();
  }
  await expectNoAxeErrors(page);

  await openLink(page, email);
  await expect(page.getByLabel("New password")).toHaveAttribute("autocomplete", "new-password");
  await page.getByLabel("New password").fill("a new long password");
  await page.getByLabel("Repeat").fill("a different password");
  await page.getByRole("button", { name: "Save and sign in" }).click();
  await expect(page.getByText("The two passwords are not the same.")).toBeVisible();
  await page.getByLabel("Repeat").fill("a new long password");
  await page.getByRole("button", { name: "Save and sign in" }).click();
  await expect(page).toHaveURL(/\/account\/companies\/new$/);

  // The used link explains this and offers a new one.
  await page.goBack();
  await page.getByLabel("New password").fill("another long password");
  await page.getByLabel("Repeat").fill("another long password");
  await page.getByRole("button", { name: "Save and sign in" }).click();
  await expect(page.getByRole("heading", { name: "This link no longer works" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Send a new link" })).toHaveAttribute("href", "/account/forgot");
  await expectNoAxeErrors(page);
});

test("a used link to confirm an email offers a new link", async ({ page }) => {
  const email = uniqueEmail("twice");
  await signUp(page, email);
  await openLink(page, email);
  const link = page.url();
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Confirm email" }).click();
  await expect(page).toHaveURL(/\/account\/companies\/new$/);
  await page.goto(link);
  await page.getByRole("button", { name: "Confirm email" }).click();
  await expect(page.getByRole("heading", { name: "This link no longer works" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send a new link" }).click();
  await expect(page.getByText("If this email still waits for confirmation, a new link is on its way.")).toBeVisible();
  // A changed email gets no new link here, and the page says where to go instead (#169).
  await expect(page.getByText("Were you changing the email of your login?", { exact: false })).toBeVisible();
});

test("a sign-up started from another page leads back to it after confirming (#169)", async ({ page }) => {
  const email = uniqueEmail("back");
  await page.goto("/account/sign-up?next=%2Faccount%2Fme");
  await page.getByLabel("Full name").fill("Ben Back");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByLabel(/I accept the terms/).check();
  await page.getByRole("button", { name: "Create login" }).click();
  await expect(page).toHaveURL(/\/account\/check-email\?email=/);
  await openLink(page, email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Confirm email" }).click();
  await expect(page).toHaveURL(/\/account\/me$/);
});

test("after sign-in, several companies show the list", async ({ page }) => {
  await page.goto("/account/sign-in");
  await signInWithPassword(page);
  await expect(page).toHaveURL(/\/account\/companies\?start=1$/);
  await expect(page.getByRole("link", { name: /Alpha Home Services LLC/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Beta Cleaning Co/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create a company" })).toBeVisible();
  await expectNoAxeErrors(page);
  await page.getByRole("link", { name: /Beta Cleaning Co/ }).click();
  await expect(page).toHaveURL(/\/t\/beta/);
});

test("my account changes name, email and password and signs out other devices", async ({ page, browser }) => {
  const email = await newLogin(page, "me");
  const phone = await browser.newContext();
  const other = await phone.newPage();
  await other.goto("/account/sign-in");
  await signInWithPassword(other, email, PASSWORD);
  await expect(other).toHaveURL(/\/account\/companies\/new$/);

  await page.goto("/account/me");
  await expect(page.getByRole("row")).toHaveCount(3);
  await expect(page.getByText("Now · this device")).toBeVisible();
  await expectNoAxeErrors(page);

  await page.getByLabel("Full name").fill("Anna Maria Lopez");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByText("The name is saved.")).toBeVisible();

  const emailForm = page.locator("#me-email");
  await emailForm.getByLabel("Email", { exact: true }).fill(uniqueEmail("new"));
  await emailForm.getByLabel("Current password").fill(PASSWORD);
  await emailForm.getByRole("button", { name: "Change email" }).click();
  await expect(page.getByText(/Your old address stays valid until you confirm the new one\.$/)).toBeVisible();

  const passwordForm = page.locator("#me-password");
  await passwordForm.getByLabel("Current password").fill("not the password");
  await passwordForm.getByLabel("New password").fill("a newer long password");
  await passwordForm.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("The current password is wrong.")).toBeVisible();
  await passwordForm.getByLabel("Current password").fill(PASSWORD);
  await passwordForm.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("The password is changed. Other devices are signed out.")).toBeVisible();
  await expect(page.getByRole("row")).toHaveCount(2);

  await other.reload();
  await expect(other).toHaveURL(/\/account\/sign-in/);
  await phone.close();
});

test("one other device can be signed out", async ({ page, browser }) => {
  const email = await newLogin(page, "device");
  const phone = await browser.newContext();
  const other = await phone.newPage();
  await other.goto("/account/sign-in");
  await signInWithPassword(other, email, PASSWORD);
  await expect(other).toHaveURL(/\/account\/companies\/new$/);
  await page.goto("/account/me");
  await page.getByRole("row").filter({ hasNotText: "this device" }).getByRole("button", { name: "Sign out" }).last().click();
  await expect(page.getByText("The device is signed out.")).toBeVisible();
  await other.reload();
  await expect(other).toHaveURL(/\/account\/sign-in/);
  await phone.close();
});

test("password managers can fill and save the forms", async ({ page }) => {
  await page.goto("/account/sign-in");
  await expect(page.getByLabel("Email")).toHaveAttribute("autocomplete", "username");
  await expect(page.getByLabel("Password")).toHaveAttribute("autocomplete", "current-password");
  await expect(page.locator("form#sign-in")).toBeVisible();
  await page.goto("/account/sign-up");
  await expect(page.getByLabel("Email")).toHaveAttribute("autocomplete", "username");
  await expect(page.getByLabel("Password")).toHaveAttribute("autocomplete", "new-password");
});

for (const width of [320, 768]) {
  test(`sign-in and sign-up work at ${width} px without sideways scrolling`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["/account/sign-in", "/account/sign-up", "/account/forgot"]) {
      await page.goto(path);
      expect(await scrollsSideways(page)).toBe(false);
    }
  });
}

test.describe("with a browser in UTC", () => {
  test.use({ timezoneId: "UTC" });
  test("the company form suggests UTC", async ({ page }) => {
    await newLogin(page, "utc");
    await expect(page.getByLabel("Time zone")).toHaveValue("UTC");
  });
});

// Issue #16: a form sent before React has started is sent by the browser itself. It must never put a password into the
// address, where it would stay in the history and in server logs.
test.describe("before the page is ready", () => {
  test.use({ javaScriptEnabled: false });

  test("the sign-in form does not put the password into the address", async ({ page }) => {
    await page.goto("/account/sign-in");
    await page.getByLabel("Email").fill(DANA.email);
    await page.getByLabel("Password").fill(DANA.password);
    const sent = page.waitForRequest((request) => request.isNavigationRequest() && request.frame() === page.mainFrame());
    await page.getByRole("button", { name: "Sign in" }).click();
    const request = await sent;
    expect(request.method()).toBe("POST");
    expect(request.url()).not.toContain("password");
    expect(request.url()).not.toContain(encodeURIComponent(DANA.email));
  });
});
