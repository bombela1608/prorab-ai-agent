import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, freshRecord, signIn } from "./helpers";

// PILOT-F9, part notifications: the bell, the page of settings and the message for waiting conversations, with the mock
// API (MOCK_API=1).

/** The bell after its first look: its name says how many notices are unread. */
const bell = (page: Page) => page.getByRole("button", { name: /^Notifications, \d+\+? unread$/ });

/** Makes the bell look again at once, as when the tab comes back to the front, instead of waiting for its next look. */
async function lookAgain(page: Page) {
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
}

/**
 * Opens the bell and shows more notices until the one named is listed. Other specs add waiting conversations to the same
 * mock while the suite runs (inbox, shell, dashboard live), and each is a newer notice, so the example notice of the
 * mock may no longer be on the first page.
 */
async function openBellUntil(page: Page, name: RegExp) {
  await bell(page).click();
  const notice = page.getByRole("menuitem", { name });
  const more = page.getByRole("menuitem", { name: "Show more" });
  await expect(async () => {
    if (!(await notice.isVisible()) && (await more.isVisible())) await more.click();
    await expect(notice).toBeVisible({ timeout: 1_000 });
  }).toPass();
  return notice;
}

test("opening a notice marks it as read and leads to its record", async ({ page }) => {
  // Its own unread notice: a retry finds the one of the first try read.
  const name = `Ivy Stone ${Date.now()}`;
  await freshRecord(page, "notification", { name });
  const title = new RegExp(`New lead from the chat: ${name}`);
  await signIn(page, "Owner", "/t/alpha");
  const notice = await openBellUntil(page, title);
  await expect(notice).toContainText("new");
  await expectNoAxeErrors(page);
  await notice.click();
  await expect(page).toHaveURL(/\/t\/alpha\/leads\/[^/]+$/);

  // The list the bell shows next may still be the one loaded before the click: look again until it has the read state.
  await expect(async () => {
    if (await page.getByRole("menu").isVisible()) await page.keyboard.press("Escape");
    await lookAgain(page);
    await expect(await openBellUntil(page, title)).not.toContainText("new", { timeout: 1_000 });
  }).toPass();
});

test("a notice of a record the person may no longer see opens not found, without naming it", async ({ page }) => {
  // The list was loaded before the record left the range of the person: the next answer would not list it.
  await page.route("**/t/alpha/graphql", async (route) => {
    const body = route.request().postDataJSON() as { operationName?: string; variables?: { unreadOnly?: boolean } } | null;
    if (body?.operationName !== "Notifications" || body.variables?.unreadOnly) return route.continue();
    const response = await route.fetch();
    const json = (await response.json()) as { data: { notifications: { nodes: unknown[] } } };
    json.data.notifications.nodes.unshift({
      __typename: "Notification",
      id: "01960000-0000-7000-8000-00000000dead",
      version: 1,
      createdAt: new Date().toISOString(),
      title: "Secret Lead Name waits for an answer",
      subject: { __typename: "Subject", type: "LEAD", id: "01960000-0000-7000-8000-00000000dead", label: "Secret Lead Name" },
      readAt: null,
    });
    await route.fulfill({ response, json });
  });
  await signIn(page, "Owner", "/t/alpha");
  await bell(page).click();
  await page.getByRole("menuitem", { name: /Secret Lead Name/ }).click();
  await expect(page.getByText("This no longer exists, or you have no access.")).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("Secret Lead Name");
});

test("each switch of the notification settings saves at once, and the sound stays on this device", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha");
  await page.getByRole("button", { name: /^Menu of/ }).click();
  await page.getByRole("menuitem", { name: "Notifications" }).click();
  await expect(page.getByRole("heading", { name: "Notifications", level: 1 })).toBeVisible();
  await expectNoAxeErrors(page);

  // The mock keeps the switch from a test before or a retry: it is turned to the other side, whichever it is.
  const email = page.getByRole("switch", { name: "A new lead comes from the chat: Email" });
  const wanted = !(await email.isChecked());
  await email.setChecked(wanted, { force: true });
  await expect(page.getByText("Saved.")).toBeVisible();
  // The sound is kept in the browser, which is new for each test.
  const sound = page.getByRole("switch", { name: "Sound for waiting conversations" });
  await expect(sound).not.toBeChecked();
  await sound.check({ force: true });

  await page.reload();
  await expect(page.getByRole("switch", { name: "A new lead comes from the chat: Email" })).toBeChecked({ checked: wanted });
  await expect(page.getByRole("switch", { name: "Sound for waiting conversations" })).toBeChecked();
});

test("a conversation that starts to wait shows a message with a way to open it, and the tab shows the number", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha");
  await expect(bell(page)).toBeVisible();
  await expect.poll(() => page.title()).toMatch(/^\(\d+\) /);

  const answer = await page.request.post("/mock/conversations", { data: { kind: "waiting" } });
  const { id } = (await answer.json()) as { id: string };
  await lookAgain(page);
  const message = page.getByRole("status").filter({ hasText: "Maria Perez waits for an answer" });
  await message.getByRole("button", { name: "Open" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/t/alpha/inbox/${id}$`));
});
