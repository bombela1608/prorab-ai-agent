import { expect, test, type Page } from "@playwright/test";
import { freshRecord, reactStarted, signIn } from "./helpers";

// The main MVP flows of a field worker and an office person on a phone, on the mock. Every page of the walk fits the
// width of the screen: nothing makes the page scroll sideways. The specialist's own steps on a visit are in
// e2e/work.spec.ts at 360 px; here the walk goes through the pages that the office uses on a phone too.

/** An iPhone 14 and its peers, the phone that most of the office people carry. */
const PHONE = { width: 390, height: 844 };

test.use({ viewport: PHONE });

/** The page is no wider than the screen: the document does not scroll sideways. */
async function expectFits(page: Page, where: string) {
  const sizes = await page.evaluate(() => ({ scroll: document.scrollingElement!.scrollWidth, screen: window.innerWidth }));
  expect(sizes.scroll, `${where} is wider than the screen`).toBeLessThanOrEqual(sizes.screen);
}

/** The dialog lies inside the screen and does not scroll sideways itself; a wide table in it scrolls in its own box. */
async function expectDialogFits(page: Page, name: string) {
  const sizes = await page.getByRole("dialog", { name }).evaluate((dialog) => {
    const box = dialog.getBoundingClientRect();
    return { left: box.left, right: box.right, scroll: dialog.scrollWidth, client: dialog.clientWidth, screen: window.innerWidth };
  });
  expect(sizes.left, `${name} starts left of the screen`).toBeGreaterThanOrEqual(0);
  expect(sizes.right, `${name} ends right of the screen`).toBeLessThanOrEqual(sizes.screen);
  expect(sizes.scroll, `${name} scrolls sideways`).toBeLessThanOrEqual(sizes.client);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await reactStarted(page);
}

test("an owner signs in on a phone and starts on a page that fits", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expectFits(page, "the start page");
  for (const path of ["/t/alpha/orders", "/t/alpha/invoices", "/t/alpha/inbox", "/t/alpha/customers", "/t/alpha/calendar"]) {
    await open(page, path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectFits(page, path);
  }
});

test("a specialist signs in on a phone, opens a visit of today and finishes it", async ({ page }) => {
  // Its own visit of today, so the walk meets no other test and a retry finds it as it was.
  const { visitId } = await freshRecord(page, "order", { customer: "Rachel Cole", services: ["Drain cleaning"], visit: { time: "13:30" } });
  await signIn(page, "Specialist", "/t/alpha");
  await expect(page).toHaveURL(/\/t\/alpha\/work$/);
  await expect(page.getByRole("heading", { name: /^Today · / })).toBeVisible();
  await expectFits(page, "My visits");

  await page.locator(`a[href$="/work/${visitId}"]`).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expectFits(page, "the visit");
  // The way back is a 48 px target, as every control on the specialist pages.
  const back = await page.getByRole("link", { name: "Back to my visits" }).boundingBox();
  expect(back?.height).toBeGreaterThanOrEqual(48);
  for (const [name, saved] of [["On my way", "On my way: saved."], ["Arrived", "Arrived: saved."], ["Start", "Start: saved."]]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("status").getByText(saved).first()).toBeVisible();
  }
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Finish the visit" });
  await expect(dialog).toBeVisible();
  await expectFits(page, "the finish dialog");
  await expectDialogFits(page, "Finish the visit");
  await dialog.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Nothing is left to do on this visit.")).toBeVisible();
  await expectFits(page, "the finished visit");
});

test("an office person makes an order for a customer at the first free time on a phone", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/orders/new");
  await expect(page.getByRole("heading", { name: "New order", level: 1 })).toBeVisible();
  await expectFits(page, "the new order");
  await page.getByRole("combobox", { name: "Customer" }).fill("Jane");
  await page.getByRole("option", { name: /Jane Stone/ }).first().click();
  await page.getByLabel("Service 1", { exact: true }).selectOption({ label: "Drain cleaning" });
  const times = page.getByRole("group", { name: "Free times" }).getByRole("button");
  await times.first().click();
  await expect(page.getByText(/Held for you: .+ min left\./)).toBeVisible();
  await expectFits(page, "the new order with a time");
  await page.getByRole("button", { name: "Create and confirm" }).click();
  await page.waitForURL(/\/orders\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("status").getByText(/Order SO-\d+ is confirmed\./)).toBeVisible();
  await expectFits(page, "the order");
});

test("an office person records a payment on an invoice on a phone", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/invoices?view=all");
  await expectFits(page, "the invoices");
  // On a phone the list shows a card for each invoice, opened by its number.
  await page.getByRole("list", { name: "All" }).getByRole("button", { name: "INV-7", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Invoice INV-7", level: 1 })).toBeVisible({ timeout: 30_000 });
  await expectFits(page, "the invoice");
  // The open invoices load slowly, as on a phone. The amount waits for their balance, or the balance would join what was
  // typed meanwhile ("87.101.00", CI run 51005463054).
  let release = () => {};
  const loaded = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/t/alpha/graphql", async (route) => {
    if ((route.request().postDataJSON() as { operationName?: string } | null)?.operationName === "PaymentInvoices") await loaded;
    await route.continue();
  });
  await page.getByRole("button", { name: "Record payment" }).click();
  const dialog = page.getByRole("dialog", { name: "Record payment" });
  await expect(dialog.getByLabel("Amount")).not.toBeEditable();
  release();
  await expect(dialog.getByLabel("Amount")).toHaveValue(/^\d+\.\d{2}$/);
  await expectFits(page, "the payment dialog");
  await expectDialogFits(page, "Record payment");
  await dialog.getByLabel("Amount").fill("1.00");
  await dialog.getByRole("button", { name: "Record $1.00" }).click();
  await expect(page.getByRole("status").getByText("The payment was recorded.")).toBeVisible();
  await expectFits(page, "the invoice after the payment");
});

test("an office person answers a customer in the inbox on a phone", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/inbox");
  await expectFits(page, "the inbox");
  const answer = await page.request.post("/mock/conversations", { data: { kind: "waiting" } });
  expect(answer.ok()).toBe(true);
  const { id } = (await answer.json()) as { id: string };
  await open(page, `/t/alpha/inbox/${id}`);
  const reply = page.getByLabel("Reply", { exact: true });
  await expect(reply).toBeVisible();
  await expectFits(page, "the conversation");
  await reply.fill("We can come on Tuesday at 10.");
  await reply.press("Enter");
  await expect(page.getByRole("list", { name: "Inbox" }).getByText("We can come on Tuesday at 10.")).toBeVisible();
  await expectFits(page, "the conversation after the reply");
});

test("an owner opens the removal of a person on a phone, and the dialog with the visits fits", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/team/members");
  await expectFits(page, "the members");
  await page.getByRole("main").locator("li, tr").filter({ hasText: "Dina Roy" }).getByRole("button", { name: "Remove" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Remove Dina Roy" });
  await dialog.getByLabel("Who takes over").selectOption({ label: "Rita Gomez" });
  await expect(dialog.getByRole("columnheader", { name: "Goes to Rita Gomez" }).or(dialog.getByText("No open visits or leads."))).toBeVisible();
  await expectFits(page, "the remove dialog");
  await expectDialogFits(page, "Remove Dina Roy");
  // Nothing is removed: the walk only looks.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
});
