import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoAxeErrors, scrollsSideways, signIn } from "./helpers";

// MVP-F8, the page of a specialist, on the mock. Dina Roy is the specialist of alpha; her visits of today at 15:00,
// 16:30 and 17:00, and of the next weekday at 16:00, exist for these tests only (src/mocks/orders.ts).

/** The smallest phone that the story names, and a large finger: 48 px. */
const PHONE = { width: 360, height: 740 };
const TOUCH_PX = 48;

test.use({ viewport: PHONE });

const visitLink = (page: Page, text: RegExp) => page.getByRole("link", { name: text });

/** A control that a thumb can reach: at least 48 px high and fully on the screen. */
async function expectTouchable(control: Locator) {
  const box = (await control.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(TOUCH_PX);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
}

async function step(page: Page, name: string, status: string) {
  const button = page.getByRole("button", { name, exact: true });
  await expectTouchable(button);
  await button.click();
  await expect(page.getByRole("status").getByText(`${name}: saved.`)).toBeVisible();
  await expect(page.getByText(status, { exact: true }).first()).toBeVisible();
}

// MVP-F8, done when 1: a complete visit, reported with one hand on a 360 px wide phone.
test("a specialist starts on My visits and reports a whole visit with one large button", async ({ page }) => {
  await signIn(page, "Specialist", "/t/alpha");
  await expect(page).toHaveURL(/\/t\/alpha\/work$/);
  await expect(page.getByRole("heading", { name: "My visits", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Today · \d+ visits$/ })).toBeVisible();
  expect(await scrollsSideways(page)).toBe(false);
  await expectNoAxeErrors(page);

  await visitLink(page, /15:00 · Drain cleaning.*Jane Stone/).click();
  await expect(page.getByRole("heading", { name: "Drain cleaning", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: /Open in maps/ })).toHaveAttribute("href", /^https:\/\/www\.google\.com\/maps\/search\//);
  expect(await scrollsSideways(page)).toBe(false);
  await expectNoAxeErrors(page);

  await step(page, "On my way", "On the way");
  await step(page, "Arrived", "Arrived");
  await step(page, "Start", "In progress");

  const finish = page.getByRole("button", { name: "Finish", exact: true });
  await expectTouchable(finish);
  await finish.click();
  const dialog = page.getByRole("dialog", { name: "Finish the visit" });
  await expect(dialog.getByText(/^Balance of the order: \$\d/)).toBeVisible();
  await dialog.getByLabel("Note for the office").fill("Cleared the drain under the sink.");
  await dialog.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("status").getByText("Finish: saved.")).toBeVisible();
  await expect(page.getByText("Nothing is left to do on this visit.")).toBeVisible();

  await page.getByRole("link", { name: "Back to my visits" }).click();
  await expect(page.getByRole("region", { name: "Done" }).getByRole("link", { name: /15:00 · Drain cleaning/ })).toBeVisible();
});

test("skipping steps and a customer who is not there need the menu and a reason", async ({ page }) => {
  await signIn(page, "Specialist", "/t/alpha/work");
  await visitLink(page, /16:30 · Camera check.*Rachel Cole/).click();
  await expect(page.getByRole("button", { name: "On my way", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "More steps" }).click();
  await expectTouchable(page.getByRole("button", { name: "Customer absent" }));
  await page.getByRole("button", { name: "Customer absent" }).click();
  const dialog = page.getByRole("dialog", { name: "Customer absent" });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText("Fill this in.")).toBeVisible();
  await dialog.getByLabel("Reason").fill("Nobody opened the door, called twice.");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").getByText("Customer absent: saved.")).toBeVisible();
  await expect(page.getByText("No show", { exact: true }).first()).toBeVisible();
});

// MVP-F8: a visit on the next weekday that the office gives to someone else meanwhile says so on the open page, without a reload.
test("a visit given to someone else by the office says so on the open page", async ({ page, browser }) => {
  await signIn(page, "Specialist", "/t/alpha/work");
  await visitLink(page, /16:00 · AC repair.*Kim Moss/).click();
  await expect(page.getByRole("heading", { name: "AC repair", level: 1 })).toBeVisible();
  const visitId = page.url().split("/").at(-1)!;

  const other = await browser.newContext();
  const office = await other.newPage();
  await signIn(office, "Admin", "/t/alpha/calendar");
  const answer = await office.evaluate(async (id) => {
    const send = async (query: string, variables: Record<string, unknown>) =>
      (
        await fetch("/t/alpha/graphql", {
          method: "POST",
          headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
          body: JSON.stringify({ query, variables }),
        })
      ).json();
    const employees = await send('query { employees(search: "Tom Weber") { nodes { id } } }', {});
    return send("mutation($id: ID!, $employeeIds: [ID!]!) { appointmentReassign(id: $id, employeeIds: $employeeIds) { errors { code reason } } }", {
      id,
      employeeIds: [employees.data.employees.nodes[0].id],
    });
  }, visitId);
  expect(answer.data.appointmentReassign.errors).toEqual([]);
  await other.close();

  await expect(page.getByRole("heading", { name: "This visit is no longer yours", level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "Back to my visits" }).click();
  await expect(visitLink(page, /16:00 · AC repair/)).toHaveCount(0);
});

/** A small PNG: the signature and the start of its first chunk. */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

// MVP-F8: photos and notes go on the order, and cash is recorded for the order, from the start of the visit on.
test("after the start a specialist adds a photo, a note and the cash taken", async ({ page }) => {
  await signIn(page, "Specialist", "/t/alpha/work");
  await visitLink(page, /17:00 · Camera check.*Kim Moss/).click();
  await expect(page.getByText("Photos, notes and payments can be added from the start of the visit until the end of its day.")).toBeVisible();
  await page.getByRole("button", { name: "More steps" }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("status").getByText("Start: saved.")).toBeVisible();

  const notes = page.getByRole("region", { name: "Notes and photos" });
  await notes.getByLabel("Add photo").setInputFiles({ name: "meter.png", mimeType: "image/png", buffer: PNG });
  await expect(notes.getByText("meter.png was added.")).toBeVisible();
  await expect(notes.getByRole("img", { name: "meter.png" })).toBeVisible();
  // A file that only claims to be a photo is refused by the check after the upload.
  await notes.getByLabel("Add photo").setInputFiles({ name: "fake.png", mimeType: "image/png", buffer: Buffer.from("%PDF-1.7 not a picture") });
  await expect(notes.getByText(/^fake\.png was not added:/)).toBeVisible();

  await notes.getByLabel("Note").fill("The meter is behind the shed.");
  await notes.getByRole("button", { name: "Add note" }).click();
  await expect(notes.getByText("The meter is behind the shed.")).toBeVisible();

  const payment = page.getByRole("region", { name: "Payment" });
  await expect(payment.getByLabel("Amount")).toHaveValue(/^\d+\.\d{2}$/);
  await payment.getByLabel("Amount").fill("20.00");
  await payment.getByLabel("Paid by").selectOption("CASH");
  await payment.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByRole("status").getByText("$20.00 was recorded.")).toBeVisible();
  expect(await scrollsSideways(page)).toBe(false);
  await expectNoAxeErrors(page);
});
