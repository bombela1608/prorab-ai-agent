import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoAxeErrors, mockErrorOnce, scrollsSideways, signIn } from "./helpers";

// MVP-F8, the page of a specialist, on the mock. Dina Roy is the specialist of alpha; her visits of today at 00:05,
// 00:10, 09:30, 15:00 and 17:00, and of the next weekday at 15:00, 16:00 and 17:00, exist for these tests only
// (src/mocks/orders.ts).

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
  await expect(page.getByRole("heading", { name: /^Today · (1 visit|\d+ visits)$/ })).toBeVisible();
  expect(await scrollsSideways(page)).toBe(false);
  await expectNoAxeErrors(page);

  await visitLink(page, /15:00 · Drain cleaning.*Jane Stone/).click();
  await expect(page.getByRole("heading", { name: "Drain cleaning", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: /Open in maps/ })).toHaveAttribute("href", /^https:\/\/www\.google\.com\/maps\/search\//);
  expect(await scrollsSideways(page)).toBe(false);
  await expectNoAxeErrors(page);

  // A double tap, as on a phone in a hurry, keeps and sends one step: a second one would be refused and stop the rest.
  const sent = sentSteps(page);
  await page.getByRole("button", { name: "On my way", exact: true }).dblclick();
  await expect(page.getByRole("status").getByText("On my way: saved.").first()).toBeVisible();
  await expect(page.getByText("On the way", { exact: true }).first()).toBeVisible();
  await step(page, "Arrived", "Arrived");
  await step(page, "Start", "In progress");
  await expect.poll(() => sent.map((entry) => entry.name)).toEqual(["WorkDepart", "WorkArrive", "WorkStart"]);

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
  await visitLink(page, /00:05 · Camera check.*Rachel Cole/).click();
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

// #238: a start on another day than the planned one asks first; the step then has the time of the confirmation.
test("starting a visit before its day asks first, and nothing is sent until the person confirms", async ({ page }) => {
  await signIn(page, "Specialist", "/t/alpha/work");
  await visitLink(page, /15:00 · Camera check.*Kim Moss/).click();
  await expect(page.getByRole("heading", { name: "Camera check", level: 1 })).toBeVisible();
  const sent = sentSteps(page);
  await page.getByRole("button", { name: "More steps" }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  const ask = page.getByRole("dialog", { name: "Start on another day?" });
  await expect(ask.getByText(/^This visit is planned for \w+ \d+, \d{4}\. Start it now\?$/)).toBeVisible();
  await expectNoAxeErrors(page);
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toHaveCount(0);
  expect(sent).toEqual([]);

  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("dialog", { name: "Start on another day?" }).getByRole("button", { name: "Start now" }).click();
  await expect(page.getByRole("status").getByText("Start: saved.")).toBeVisible();
  await expect.poll(() => sent.map((entry) => entry.name)).toEqual(["WorkStart"]);
});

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
  // The field is empty for the next note, so a second tap does not add the same note again.
  await expect(notes.getByLabel("Note")).toHaveValue("");

  const payment = page.getByRole("region", { name: "Payment" });
  await expect(payment.getByLabel("Amount")).toHaveValue(/^\d+\.\d{2}$/);
  const balanceLine = payment.getByText(/^Balance of the order: /);
  const before = await balanceLine.textContent();
  await payment.getByLabel("Amount").fill("20.00");
  await payment.getByLabel("Paid by").selectOption("CASH");
  await payment.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByRole("status").getByText("$20.00 was recorded.")).toBeVisible();
  // The field offers the new balance, not the amount just paid, so a second tap does not pay it twice.
  await expect(balanceLine).not.toHaveText(before!);
  const balance = (await balanceLine.textContent())!.replace(/^Balance of the order: \$/, "").replace(/,/g, "");
  await expect(payment.getByLabel("Amount")).toHaveValue(Number(balance) > 0 ? balance : "");
  await expect(payment.getByLabel("Amount")).not.toHaveValue("20.00");
  expect(await scrollsSideways(page)).toBe(false);
  await expectNoAxeErrors(page);
});

const STEP_OPERATIONS = ["WorkDepart", "WorkArrive", "WorkStart", "WorkFinish", "WorkReturnNeeded", "WorkCustomerAbsent"];

/** The steps that reached the server: requests that got an answer, with their name, key and time. */
function sentSteps(page: Page) {
  const sent: { name: string; key: string; occurredAt: string }[] = [];
  page.on("requestfinished", (request) => {
    if (request.method() !== "POST" || !request.url().includes("/graphql")) return;
    const body = request.postDataJSON() as { operationName?: string; variables?: { occurredAt?: string } } | null;
    if (body?.operationName && STEP_OPERATIONS.includes(body.operationName)) {
      sent.push({ name: body.operationName, key: request.headers()["idempotency-key"], occurredAt: body.variables!.occurredAt! });
    }
  });
  return sent;
}

// MVP-F8, done when 2: three steps made without a connection arrive once, in order, with the right times.
test("steps made without a connection wait on the phone and arrive once, in order, with their times", async ({ page }) => {
  await signIn(page, "Specialist", "/t/alpha/work");
  await visitLink(page, /09:30 · AC repair.*Jane Stone/).click();
  await expect(page.getByRole("heading", { name: "AC repair", level: 1 })).toBeVisible();
  const sent = sentSteps(page);

  await page.context().setOffline(true);
  const pressed: number[] = [];
  for (const [name, status, waiting] of [
    ["On my way", "On the way", "1 step will be sent later."],
    ["Arrived", "Arrived", "2 steps will be sent later."],
    ["Start", "In progress", "3 steps will be sent later."],
  ] as const) {
    pressed.push(Date.now());
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.getByText(waiting)).toBeVisible();
    await expect(page.getByText(status, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByText(/^No connection\. Data from \d{2}:\d{2}\./)).toBeVisible();
  await expect(page.getByRole("list", { name: "Waiting" }).getByRole("listitem")).toHaveCount(3);
  // Photos, notes and payments need a connection.
  await expect(page.getByText("Photos, notes and payments need a connection.")).toBeVisible();
  const back = Date.now();
  await page.context().setOffline(false);

  await expect(page.getByText(/steps? will be sent later/)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Notes and photos" })).toBeVisible();
  expect(sent.map((step) => step.name)).toEqual(["WorkDepart", "WorkArrive", "WorkStart"]);
  expect(new Set(sent.map((step) => step.key)).size).toBe(3);
  const times = sent.map((step) => Date.parse(step.occurredAt));
  times.forEach((time, index) => {
    expect(time).toBeGreaterThanOrEqual(pressed[index] - 1000);
    expect(time).toBeLessThan(back);
  });
  expect([...times].sort((a, b) => a - b)).toEqual(times);
});

// MVP-F8, done when 3: a visit that the office gave to another person meanwhile shows this, and its waiting steps stop.
test("waiting steps of a visit given to someone else meanwhile stop, with the reason", async ({ page, browser }) => {
  await signIn(page, "Specialist", "/t/alpha/work");
  await visitLink(page, /17:00 · Drain cleaning.*Rachel Cole/).click();
  await expect(page.getByRole("heading", { name: "Drain cleaning", level: 1 })).toBeVisible();
  const visitId = page.url().split("/").at(-1)!;

  await page.context().setOffline(true);
  await page.getByRole("button", { name: "On my way", exact: true }).click();
  await expect(page.getByText("1 step will be sent later.")).toBeVisible();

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

  await page.context().setOffline(false);
  const stopped = page.getByRole("alert").filter({ hasText: "Steps were not sent" });
  await expect(stopped).toContainText("This visit is no longer yours");
  await expect(page.getByRole("heading", { name: "This visit is no longer yours", level: 1 })).toBeVisible();
  await stopped.getByRole("button", { name: "Remove these steps" }).click();
  await expect(page.getByText("Steps were not sent")).toHaveCount(0);
});

// MVP-F8: the page opens without a connection if it was open on this phone before, and shows the time of its data.
test("a step that the server refuses as a whole stops with the reason instead of waiting for ever", async ({ page }) => {
  await signIn(page, "Specialist", "/t/alpha/work");
  await visitLink(page, /11:30 · AC repair.*Rachel Cole/).click();
  await expect(page.getByRole("heading", { name: "AC repair", level: 1 })).toBeVisible();
  // A top-level error that no retry changes, as FORBIDDEN after the role lost its permission.
  await mockErrorOnce(page, "NOT_IMPLEMENTED");
  await page.getByRole("button", { name: "On my way", exact: true }).click();
  await expect(page.getByText("Steps were not sent")).toBeVisible();
  await expect(page.getByText(/steps? will be sent later/)).toHaveCount(0);
});

// #154 item 2: a refused step must not move the visit on, or the next step would join the stopped ones and be removed
// with them.
test("a refused step leaves the visit as it was, and no new step can join the stopped ones", async ({ page }) => {
  await signIn(page, "Specialist", "/t/alpha/work");
  await visitLink(page, /11:30 · AC repair.*Rachel Cole/).click();
  await expect(page.getByRole("heading", { name: "AC repair", level: 1 })).toBeVisible();
  await mockErrorOnce(page, "NOT_IMPLEMENTED");
  await page.getByRole("button", { name: "On my way", exact: true }).click();
  await expect(page.getByText("Steps were not sent")).toBeVisible();
  await expect(page.getByRole("button", { name: "Arrived", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "On my way", exact: true })).toBeDisabled();
  await expect(page.getByText("Remove the steps that were not sent before reporting more.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Remove these steps" }).click();
  await expect(page.getByRole("button", { name: "On my way", exact: true })).toBeEnabled();
});

test("My visits opens again without a connection, with the time of its data", async ({ page }) => {
  await signIn(page, "Specialist", "/t/alpha/work");
  await page.evaluate(() => navigator.serviceWorker.ready);
  // The first load registered the service worker; this one goes through it and is kept.
  await page.reload();
  await expect(page.getByRole("heading", { name: "My visits", level: 1 })).toBeVisible();
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "My visits", level: 1 })).toBeVisible();
  await expect(page.getByText(/^No connection\. Data from \d{2}:\d{2}\./)).toBeVisible();
  await page.context().setOffline(false);
});

test("signing out with waiting steps asks first and then deletes them", async ({ page }) => {
  await signIn(page, "Specialist", "/t/alpha/work");
  await visitLink(page, /00:10 · Drain cleaning.*Kim Moss/).click();
  await expect(page.getByRole("heading", { name: "Drain cleaning", level: 1 })).toBeVisible();
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "More steps" }).click();
  await page.getByRole("button", { name: "Customer absent" }).click();
  await page.getByRole("dialog", { name: "Customer absent" }).getByLabel("Reason").fill("Not there.");
  await page.getByRole("dialog", { name: "Customer absent" }).getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("1 step will be sent later.")).toBeVisible();
  // The server stays out of reach before the browser is online again, or the page sends the step at once.
  await page.route("**/t/alpha/graphql", (route) => route.abort("internetdisconnected"));
  await page.context().setOffline(false);

  await page.getByRole("button", { name: /^Menu of / }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  const ask = page.getByRole("dialog", { name: "Delete the steps that wait?" });
  await expect(ask).toContainText("Steps of your visits that were not sent yet: 1.");
  await ask.getByRole("button", { name: "Delete and sign out" }).click();
  await expect(page).toHaveURL(/\/account\/sign-in/);
  expect(await page.evaluate(() => indexedDB.databases().then((list) => list.map((entry) => entry.name)))).not.toContainEqual(expect.stringMatching(/^prorab-offline-/));
});
