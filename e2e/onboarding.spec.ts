import { expect, test } from "@playwright/test";
import { expectNoAxeErrors } from "./helpers";
import { createCompany, linkFromMail, PASSWORD, signUpAndConfirm, uniqueEmail } from "./real";

// MVP-I2, done when 1: one path with the real server and no prepared data. An owner signs up with the link from
// Mailpit, creates the company, sets the opening hours and a service, and invites a colleague, who signs up from the
// invitation and lands on the first page of their role.

test("from sign-up to a working team, with the real server", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const owner = uniqueEmail("owner");
  await signUpAndConfirm(page, owner, "Olivia Owner");
  const slug = await createCompany(page, `Team Path ${Date.now()}`);
  await expect(page.getByRole("heading", { name: "Get started" })).toBeVisible();

  // Opening hours with the address of the only location.
  await page.getByRole("link", { name: "Continue with the address" }).click();
  await page.getByLabel("Street and number").fill("1 Pine St");
  await page.getByLabel("City").fill("Boston");
  await page.getByLabel("State or region").fill("MA");
  await page.getByLabel("Postal code").fill("02101");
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
