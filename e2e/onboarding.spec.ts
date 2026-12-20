import { expect, test, type Browser, type Page } from "@playwright/test";
import { expectNoAxeErrors } from "./helpers";
import { createCompany, linkFromMail, PASSWORD, signUpAndConfirm, uniqueCompanyName, uniqueEmail } from "./real";

// MVP-I2, with the real server and no prepared data. Done when 1: one path. An owner signs up with the link from
// Mailpit, creates the company, sets the opening hours and a service, and invites a colleague, who signs up from the
// invitation and lands on the first page of their role.

test("from sign-up to a working team, with the real server", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const owner = uniqueEmail("owner");
  await signUpAndConfirm(page, owner, "Olivia Owner");
  const slug = await createCompany(page, uniqueCompanyName("Team Path"));
  await expect(page.getByRole("heading", { name: "Get started" })).toBeVisible();

  // The address of the company form is the address of the only location, so that step is done; the hours change.
  await expect(page.getByRole("list", { name: "Get started" }).getByRole("listitem").first()).toHaveText(/Address and opening hours, done/);
  await page.getByRole("list", { name: "Get started" }).getByRole("link", { name: /Address and opening hours/ }).click();
  await expect(page.getByLabel("Street and number")).toHaveValue("1 Pine St");
  await page.getByRole("group", { name: "Monday" }).getByLabel("Monday, hours 1: To").fill("18:00");
  await page.getByRole("button", { name: "Copy Monday to Tuesday–Friday" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${slug}$`));
  await expect(page.getByRole("list", { name: "Get started" }).getByRole("listitem").first()).toHaveText(/Address and opening hours, done/);

  // A service.
  await page.getByRole("link", { name: "Continue with services" }).click();
  await page.getByRole("link", { name: "New service" }).first().click();
  await page.getByLabel("Name").fill("Gutter cleaning");
  await page.getByLabel("Minutes").fill("30");
  await page.getByLabel("Price").fill("95");
  await page.getByRole("button", { name: "Save" }).click();
  // From the setup, the next step opens at once (#366).
  await page.waitForURL(new RegExp(`/t/${slug}/settings/tax\\?from=start$`));
  await page.goto(`/t/${slug}/services`);
  await expect(page.getByRole("row", { name: /Gutter cleaning/ })).toContainText("$95.00");

  // The invitation of a colleague.
  const colleague = uniqueEmail("colleague");
  await page.goto(`/t/${slug}/team/members`);
  await page.getByRole("button", { name: "Invite member" }).first().click();
  const drawer = page.getByRole("dialog", { name: "Invite member" });
  await drawer.getByLabel("Email").fill(colleague);
  await drawer.getByLabel("Role").selectOption({ label: "Operations" });
  await drawer.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByRole("status").getByText(`The invitation went to ${colleague}. It works for 7 days.`)).toBeVisible();

  // The colleague signs up from the invitation in another browser and lands on the first page of their role.
  const other = await browser.newContext();
  const invited = await other.newPage();
  await invited.goto(await linkFromMail(colleague, /^\/account\/invite\//));
  await expect(invited.getByText(new RegExp(`You are invited to .+ as Operations, with ${colleague.replace(/[.+]/g, "\\$&")}\\.`))).toBeVisible();
  await invited.getByLabel("Full name").fill("Carl Colleague");
  await invited.getByLabel("Password").fill(PASSWORD);
  await invited.getByRole("checkbox").check();
  await invited.getByRole("button", { name: "Create login and join" }).click();
  await invited.waitForURL(new RegExp(`/t/${slug}(/|$)`));
  await expect(invited.getByRole("heading", { name: /^Today, / })).toBeVisible();
  await expect(invited.getByRole("navigation", { name: "Main menu" }).getByRole("link", { name: "Orders" })).toBeVisible();
  await expectNoAxeErrors(invited);
  await other.close();

  await page.reload();
  await expect(page.getByRole("row", { name: /Carl Colleague/ })).toContainText("Active");
});

/** A new owner with a new company, through the real sign-up. Returns the slug. */
async function ownerWithCompany(page: Page, name: string) {
  await signUpAndConfirm(page, uniqueEmail("owner"), name);
  return createCompany(page, uniqueCompanyName(`${name} Co`));
}

/** Invites an email with a role from the members page and waits until it is sent. */
async function invite(page: Page, slug: string, email: string, role: string) {
  await page.goto(`/t/${slug}/team/members`);
  await page.getByRole("button", { name: "Invite member" }).first().click();
  const drawer = page.getByRole("dialog", { name: "Invite member" });
  await drawer.getByLabel("Email").fill(email);
  await drawer.getByLabel("Role").selectOption({ label: role });
  await drawer.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByRole("status").getByText(`The invitation went to ${email}. It works for 7 days.`)).toBeVisible();
}

/** The invited person signs up from the newest link of their invitation, in a browser of their own. */
async function join(browser: Browser, slug: string, email: string, fullName: string) {
  const context = await browser.newContext();
  const person = await context.newPage();
  await person.goto(await linkFromMail(email, /^\/account\/invite\//));
  await person.getByLabel("Full name").fill(fullName);
  await person.getByLabel("Password").fill(PASSWORD);
  await person.getByRole("checkbox").check();
  await person.getByRole("button", { name: "Create login and join" }).click();
  await person.waitForURL(new RegExp(`/t/${slug}(/|$)`));
  return { context, person };
}

test("an old, a withdrawn and another login's invitation each end on a page that says what to do", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const slug = await ownerWithCompany(page, "Ines Invites");
  const email = uniqueEmail("lee");
  await invite(page, slug, email, "Operations");
  const firstLink = await linkFromMail(email, /^\/account\/invite\//);

  // Signed in as the owner, the link is for another email: the page says so and offers to switch.
  await page.goto(firstLink);
  await expect(page.getByText(new RegExp(`This invitation is for ${email.replace(/[.+]/g, "\\$&")}\\.`))).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out and continue" })).toBeVisible();

  // Sent again: the old link no longer works.
  await page.goto(`/t/${slug}/team/members`);
  await page
    .getByRole("row", { name: new RegExp(email) })
    .getByRole("button", { name: "Send again" })
    .click();
  await expect(page.getByRole("status").getByText(`A new invitation went to ${email}. The old link no longer works.`)).toBeVisible();
  const other = await browser.newContext();
  const person = await other.newPage();
  await person.goto(firstLink);
  await expect(person.getByRole("heading", { name: "This invitation no longer works" })).toBeVisible();
  await expect(person.getByText("Ask the company for a new one.")).toBeVisible();

  // Withdrawn: the new link no longer works either.
  await expect.poll(async () => (await linkFromMail(email, /^\/account\/invite\//)) !== firstLink).toBe(true);
  const secondLink = await linkFromMail(email, /^\/account\/invite\//);
  await page
    .getByRole("row", { name: new RegExp(email) })
    .getByRole("button", { name: "Withdraw" })
    .click();
  await page
    .getByRole("dialog", { name: `Withdraw the invitation to ${email}?` })
    .getByRole("button", { name: "Withdraw" })
    .click();
  await expect(page.getByRole("status").getByText(`The invitation to ${email} is withdrawn.`)).toBeVisible();
  await person.goto(secondLink);
  await expect(person.getByRole("heading", { name: "This invitation no longer works" })).toBeVisible();
  await other.close();
});

test("a change of role and a removal work with the next click of that person", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const slug = await ownerWithCompany(page, "Mona Manager");
  const email = uniqueEmail("omar");
  const name = `Omar ${Date.now().toString(36)}`;
  await invite(page, slug, email, "Operations");
  const { context, person } = await join(browser, slug, email, name);
  await person.goto(`/t/${slug}/calendar`);
  await expect(person.getByRole("heading", { name: "Calendar", level: 1 })).toBeVisible();

  // Finance has no calendar: the next click of the person shows it.
  await page.goto(`/t/${slug}/team/members`);
  await page
    .getByRole("row", { name: new RegExp(name) })
    .getByRole("button", { name: "Change role" })
    .click();
  const drawer = page.getByRole("dialog", { name: `Role of ${name}` });
  await drawer.getByLabel("Role").selectOption({ label: "Finance" });
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").getByText(`${name} is now Finance.`)).toBeVisible();
  await person.reload();
  await expect(person.getByText("This no longer exists, or you have no access.")).toBeVisible();
  await person.goto(`/t/${slug}/invoices`);
  await expect(person.getByRole("heading", { name: "Invoices", level: 1 })).toBeVisible();

  // Removed without open work: the next click ends the access.
  await page
    .getByRole("row", { name: new RegExp(name) })
    .getByRole("button", { name: "Remove" })
    .click();
  await page
    .getByRole("dialog", { name: `Remove ${name}` })
    .getByRole("button", { name: `Remove ${name}` })
    .click();
  await expect(page.getByRole("status").getByText(`${name} is removed.`)).toBeVisible();
  await person.reload();
  await expect(person.getByText(/This page could not be found|This no longer exists, or you have no access/)).toBeVisible();
  await context.close();
});
