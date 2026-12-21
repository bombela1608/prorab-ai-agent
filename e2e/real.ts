import { expect, type Page } from "@playwright/test";
import { fillCompanyAddress } from "./helpers";

// Helpers of the integration specs (MVP-I2 onwards), which use the real server, the real database and Mailpit.

/** The web API of Mailpit in compose.yaml. */
const MAILPIT = "http://localhost:8025";
/** How long an email may take: the worker sends it in its next round, about every second. */
const MAIL_WAIT_MS = 20_000;

export const PASSWORD = "a long enough password";

/** An email address that no other test or run uses. */
export const uniqueEmail = (name: string) => `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@company.example`;

/**
 * A company name whose suggested web address no other test or run uses. A time stamp alone is not enough: tests in
 * parallel workers can read the same millisecond and then race for the same address (#558).
 */
export const uniqueCompanyName = (label: string) => `${label} ${Date.now().toString(36)} ${Math.floor(Math.random() * 36 ** 4).toString(36)}`;

/** The newest link of an email to this address whose path matches, read from Mailpit. Waits until the email is there. */
export async function linkFromMail(to: string, path: RegExp): Promise<string> {
  let link: string | null = null;
  await expect
    .poll(
      async () => {
        const search = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
        const { messages } = (await search.json()) as { messages: { ID: string }[] };
        for (const { ID } of messages) {
          const { Text } = (await (await fetch(`${MAILPIT}/api/v1/message/${ID}`)).json()) as { Text: string };
          const found = Text.match(/https?:\/\/\S+/g)?.find((url) => path.test(new URL(url).pathname));
          if (found) {
            link = found;
            return true;
          }
        }
        return false;
      },
      { timeout: MAIL_WAIT_MS, message: `No email to ${to} with a link to ${path}` },
    )
    .toBe(true);
  return link!;
}

/** Creates a login with the sign-up form and confirms its email with the link from Mailpit. Ends on "new company". */
export async function signUpAndConfirm(page: Page, email: string, fullName: string) {
  await page.goto("/account/sign-up");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Full name").fill(fullName);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByLabel(/I accept the terms/).check();
  await page.getByRole("button", { name: "Create login" }).click();
  await expect(page).toHaveURL(/\/account\/check-email\?email=/);
  // Only the path: the dev database and Mailpit are shared, and another server's worker may have written the link.
  const link = new URL(await linkFromMail(email, /^\/account\/verify\//));
  await page.goto(`${link.pathname}${link.search}`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Confirm email" }).click();
  await expect(page).toHaveURL(/\/account\/companies\/new$/);
}

/** Creates a company from "new company" and returns its slug. */
export async function createCompany(page: Page, name: string): Promise<string> {
  await page.getByLabel("Company name").fill(name);
  await expect(page.getByText(/ is free\.$/)).toBeVisible();
  await page.getByLabel("Industry").selectOption("service_and_maintenance");
  await fillCompanyAddress(page);
  await page.getByRole("button", { name: "Create company" }).click();
  await page.waitForURL(/\/t\/[a-z0-9-]+(\/|$)/);
  return new URL(page.url()).pathname.split("/")[2];
}
