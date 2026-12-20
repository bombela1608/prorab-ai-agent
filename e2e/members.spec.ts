import { expect, test, type Browser, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// MVP-F4: the members page and the invitation, with the mock API. Links come from the mailbox of the mock.

const uniqueEmail = (name: string) => `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@company.example`;

async function invite(page: Page, email: string, role: string, employee?: string) {
  await page.getByRole("button", { name: "Invite member" }).first().click();
  const drawer = page.getByRole("dialog", { name: "Invite member" });
  await drawer.getByLabel("Email").fill(email);
  await drawer.getByLabel("Role").selectOption({ label: role });
  if (employee) await drawer.getByLabel("Employee").selectOption({ label: employee });
  await drawer.getByRole("button", { name: "Send invitation" }).click();
  return drawer;
}

/** Invites and waits until the invitation is sent. */
async function invited(page: Page, email: string, role: string) {
  const drawer = await invite(page, email, role);
  await expect(page.getByRole("status").getByText(`The invitation went to ${email}. It works for 7 days.`)).toBeVisible();
  await expect(drawer).toHaveCount(0);
}

async function openInvitation(page: Page, email: string) {
  await page.goto("/mock/mailbox");
  await page.getByRole("listitem").filter({ hasText: email }).first().getByRole("link", { name: "Open the link" }).click();
  await page.waitForURL(/\/account\/invite\//);
}

test("an owner invites with a role, sees the last day, and an email that is taken links to the person", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/team/members");
  await expect(page.getByRole("row", { name: /Dana Brooks/ })).toContainText("Owner");
  const email = uniqueEmail("kim");
  const drawer = await invite(page, email, "Finance");
  await expect(page.getByRole("status").getByText(`The invitation went to ${email}. It works for 7 days.`)).toBeVisible();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole("row", { name: new RegExp(email) })).toContainText(/Invited · until \w+ \d+/);

  const again = await invite(page, email, "HR");
  await expect(again.getByText("This email is already invited or a member.").first()).toBeVisible();
  await again.getByRole("link", { name: "Show this person" }).click();
  await expect(page).toHaveURL(new RegExp(`search=${encodeURIComponent(email)}`));
  await expect(page.getByRole("row", { name: new RegExp(email) })).toBeVisible();
  await expectNoAxeErrors(page);
});

test("an open invitation is sent again or withdrawn; the old link then says to ask for a new one", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/team/members");
  const email = uniqueEmail("lee");
  await invited(page, email, "Operations");
  await openInvitation(page, email);
  const firstLink = page.url();

  await page.goto("/t/alpha/team/members");
  const row = page.getByRole("row", { name: new RegExp(email) });
  await row.getByRole("button", { name: "Send again" }).click();
  await expect(page.getByRole("status").getByText(`A new invitation went to ${email}. The old link no longer works.`)).toBeVisible();
  await page.goto(firstLink);
  await expect(page.getByRole("heading", { name: "This invitation no longer works" })).toBeVisible();
  await expect(page.getByText("Ask the company for a new one.")).toBeVisible();

  await page.goto("/t/alpha/team/members");
  await page.getByRole("row", { name: new RegExp(email) }).getByRole("button", { name: "Withdraw" }).click();
  await page.getByRole("dialog", { name: `Withdraw the invitation to ${email}?` }).getByRole("button", { name: "Withdraw" }).click();
  await expect(page.getByRole("status").getByText(`The invitation to ${email} is withdrawn.`)).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(email) })).toHaveCount(0);
});

/** Adds an employee without a login on the employees page and returns the name. */
async function newEmployee(page: Page, first: string) {
  const name = `${first} ${Date.now().toString(36)}`;
  await page.goto("/t/alpha/team/employees");
  await page.getByRole("button", { name: "Add employee" }).click();
  const drawer = page.getByRole("dialog", { name: "Add employee" });
  await drawer.getByLabel("Full name").fill(name);
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(drawer).toHaveCount(0);
  return name;
}

/** The invited person opens the link in another browser, makes a login with one form, and lands in the company. */
async function join(browser: Browser, email: string, fullName: string) {
  const context = await browser.newContext();
  const invited = await context.newPage();
  await openInvitation(invited, email);
  await invited.getByLabel("Full name").fill(fullName);
  await invited.getByLabel("Password").fill("a long enough password");
  await invited.getByRole("checkbox").check();
  await invited.getByRole("button", { name: "Create login and join" }).click();
  await invited.waitForURL(/\/t\/alpha/);
  return { context, invited };
}

test("an invited person without a login reaches the company with one form, linked to their employee", async ({ page, browser }) => {
  await signIn(page, "Owner");
  const name = await newEmployee(page, "Ivy");
  await page.getByLabel("Search employees").fill(name);
  // The search applies after a pause and replaces the URL; a click before that would be undone by it.
  await page.waitForURL(/search=/);
  // "Invite" of an employee without a login opens the invitation with this employee.
  await page.getByRole("link", { name: `Invite ${name} to sign in` }).click();
  await page.waitForURL(/\/team\/members\?invite=/);
  const drawer = page.getByRole("dialog", { name: "Invite member" });
  // The first visit of the page compiles it on the dev server, which takes a while in CI.
  await expect(drawer).toBeVisible({ timeout: 30_000 });
  await expect(drawer.getByLabel("Employee")).toHaveValue(/.+/);
  const email = uniqueEmail("ivy");
  await drawer.getByLabel("Email").fill(email);
  await drawer.getByLabel("Role").selectOption({ label: "HR" });
  await drawer.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("HR");

  const context = await browser.newContext();
  const invited = await context.newPage();
  await openInvitation(invited, email);
  await expect(invited.getByText(`You are invited to Alpha Home Services LLC as HR, with ${email}.`)).toBeVisible();
  await expect(invited.getByLabel("Email (cannot be changed)")).toHaveValue(email);
  await expectNoAxeErrors(invited);
  // Form 1 of at most 3: name, password, terms. Then the company opens.
  await invited.getByLabel("Full name").fill(name);
  await invited.getByLabel("Password").fill("a long enough password");
  await invited.getByRole("checkbox").check();
  await invited.getByRole("button", { name: "Create login and join" }).click();
  await invited.waitForURL(/\/t\/alpha/);
  await expect(invited.getByRole("navigation", { name: "Main menu" }).getByRole("link", { name: "Employees" })).toBeVisible();
  await context.close();

  await page.goto("/t/alpha/team/members");
  await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("Active");
});

test("when joining fails after the login was made, one button joins, without signing up again", async ({ page, browser }) => {
  await signIn(page, "Owner", "/t/alpha/team/members");
  const email = uniqueEmail("retry");
  await invited(page, email, "Operations");
  const context = await browser.newContext();
  const person = await context.newPage();
  await openInvitation(person, email);
  // The login is made, then the first try to join fails, as with a lost connection.
  let failed = false;
  await person.route("**/account/graphql", (route) => {
    if (!failed && route.request().postDataJSON()?.operationName === "InvitationAccept") {
      failed = true;
      return route.fulfill({ status: 503, body: "" });
    }
    return route.continue();
  });
  await person.getByLabel("Full name").fill(`Rae ${Date.now().toString(36)}`);
  await person.getByLabel("Password").fill("a long enough password");
  await person.getByRole("checkbox").check();
  await person.getByRole("button", { name: "Create login and join" }).click();
  const join = person.getByRole("button", { name: /^Join / });
  await expect(join).toBeVisible();
  await expect(person.getByLabel("Password")).toHaveCount(0);
  await join.click();
  await person.waitForURL(/\/t\/alpha/);
  await context.close();
});

test("another signed-in login is told the invitation is for another email, and can switch", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/team/members");
  const email = uniqueEmail("rosa");
  await invited(page, email, "Specialist");
  await openInvitation(page, email);
  await expect(page.getByText(`You are signed in as dana@alpha.example. This invitation is for ${email}.`)).toBeVisible();
  await page.getByRole("button", { name: "Sign out and continue" }).click();
  await expect(page.getByRole("button", { name: "Create login and join" })).toBeVisible();
});

test("a sign-up from the invitation that is not signed in at once says which mailbox to check (#169)", async ({ page, browser }) => {
  await signIn(page, "Owner", "/t/alpha/team/members");
  const email = uniqueEmail("late");
  await invited(page, email, "Operations");
  const context = await browser.newContext();
  const person = await context.newPage();
  await openInvitation(person, email);
  // As when the invitation ends while the form is open, or the email has a login: the server sent an email instead.
  await person.route("**/auth/sign-up", (route) => route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ status: "email_unverified" }) }));
  await person.getByLabel("Full name").fill(`Lee ${Date.now().toString(36)}`);
  await person.getByLabel("Password").fill("a long enough password");
  await person.getByRole("checkbox").check();
  await person.getByRole("button", { name: "Create login and join" }).click();
  await person.waitForURL(/\/account\/check-email\?email=/);
  await context.close();
});

test("switching login keeps the page and says why when signing out fails (#169)", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/team/members");
  const email = uniqueEmail("stay");
  await invited(page, email, "Specialist");
  await openInvitation(page, email);
  await page.route("**/auth/sign-out", (route) => route.abort());
  await page.getByRole("button", { name: "Sign out and continue" }).click();
  await expect(page.getByText("No connection. Your input is kept.")).toBeVisible();
  await expect(page.getByText(`You are signed in as dana@alpha.example. This invitation is for ${email}.`)).toBeVisible();
});

test("the last owner cannot be suspended or removed, and says why", async ({ page }) => {
  await signIn(page, "Owner", "/t/beta/team/members");
  const owner = page.getByRole("row", { name: /Dana Brooks/ });
  await expect(owner.getByRole("button", { name: "Change role" })).toBeDisabled();
  await expect(owner.getByRole("button", { name: "Suspend" })).toBeDisabled();
  await expect(owner.getByRole("button", { name: "Remove" })).toBeDisabled();
  await expect(owner.getByText("The last owner must stay. Make another person owner first.").first()).toBeAttached();
});

test("with a second owner, a search for one owner does not take them for the last one", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/team/members");
  const setRole = async (name: string, role: string) => {
    await page.getByRole("row", { name: new RegExp(name) }).getByRole("button", { name: "Change role" }).click();
    const drawer = page.getByRole("dialog", { name: `Role of ${name}` });
    await drawer.getByLabel("Role").selectOption({ label: role });
    await drawer.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status").getByText(`${name} is now ${role}.`)).toBeVisible();
  };
  await setRole("Rita Gomez", "Owner");
  try {
    // The search shows Dana alone; the other owner is not on the screen, but still there.
    await page.getByLabel("Search members").fill("Dana");
    const dana = page.getByRole("row", { name: /Dana Brooks/ });
    await expect(page.getByRole("row", { name: /Rita Gomez/ })).toHaveCount(0);
    await expect(dana.getByRole("button", { name: "Suspend" })).toBeEnabled();
  } finally {
    await page.getByLabel("Search members").fill("");
    await setRole("Rita Gomez", "Operations");
  }
});

test("removing a person names their open visits and who takes them over", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/team/members");
  await page.getByRole("row", { name: /Dina Roy/ }).getByRole("button", { name: "Remove" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove Dina Roy" });
  await expect(dialog.getByText("Dina Roy loses access with the next click. Past visits stay.")).toBeVisible();
  await dialog.getByLabel("Who takes over").selectOption({ label: "Rita Gomez" });
  await expect(dialog.getByRole("columnheader", { name: "Goes to Rita Gomez" }).or(dialog.getByText("No open visits or leads."))).toBeVisible();
  await expectNoAxeErrors(page);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
});

test("a removed person leaves the list and loses access with the next click", async ({ page, browser }) => {
  await signIn(page, "Owner", "/t/alpha/team/members");
  const email = uniqueEmail("omar");
  const name = `Omar ${Date.now().toString(36)}`;
  await invited(page, email, "Operations");
  const { context, invited: person } = await join(browser, email, name);

  await page.reload();
  await page.getByRole("row", { name: new RegExp(name) }).getByRole("button", { name: "Remove" }).click();
  await page.getByRole("dialog", { name: `Remove ${name}` }).getByRole("button", { name: `Remove ${name}` }).click();
  await expect(page.getByRole("status").getByText(`${name} is removed.`)).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toHaveCount(0);

  await person.reload();
  await expect(person.getByText(/This page could not be found|This no longer exists, or you have no access/)).toBeVisible();
  await context.close();
});

for (const [role, members, invites] of [
  ["Owner", true, true],
  ["Admin", true, true],
  ["Operations", false, false],
  ["Finance", false, false],
  ["HR", false, false],
  ["Specialist", false, false],
] as const) {
  test(`${role} ${members ? "sees the members and can invite" : "does not find the members page"}`, async ({ page }) => {
    await signIn(page, role, "/t/alpha/team/members");
    const menu = page.getByRole("navigation");
    if (members) {
      await expect(menu.getByRole("link", { name: "Members" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Team members" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Invite member" }).first()).toHaveCount(invites ? 1 : 0);
    } else {
      await expect(menu.getByRole("link", { name: "Members" })).toHaveCount(0);
      await expect(page.getByText("This no longer exists, or you have no access.")).toBeVisible();
    }
  });
}
