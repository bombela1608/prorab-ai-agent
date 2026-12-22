import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, freshRecord, signIn } from "./helpers";

// MVP-F6, part orders: the order list and the order page, with the mock API. The orders of alpha are in
// src/mocks/orders.ts, numbered in the order they are made there. A test that changes an order makes its own with
// freshRecord, so a retry finds it as it was.

async function openOrder(page: Page, number: string, role = "Owner") {
  await signIn(page, role, "/t/alpha/orders?view=all");
  await page.getByRole("button", { name: number, exact: true }).click();
  await expect(page.getByRole("heading", { name: `Order ${number}`, level: 1 })).toBeVisible();
}

/** Opens an order that the test made for itself, by its id. */
async function openFresh(page: Page, order: { id: string; number: string }) {
  await signIn(page, "Owner", `/t/alpha/orders/${order.id}`);
  await expect(page.getByRole("heading", { name: `Order ${order.number}`, level: 1 })).toBeVisible();
}

const main = (page: Page) => page.locator("main");

test("the views show open orders, those to confirm with their end, and those that need a visit", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/orders");
  const views = page.getByRole("navigation", { name: "Views of the orders" });
  await expect(page.getByRole("row", { name: /SO-3 / })).toContainText("Dina Roy");
  await expect(page.getByRole("row", { name: /SO-13 / })).toHaveCount(0);
  await expectNoAxeErrors(page);

  await views.getByRole("link", { name: /To confirm/ }).click();
  await expect(page).toHaveURL(/view=toConfirm/);
  await expect(page.getByRole("columnheader", { name: "Cancelled if not confirmed" })).toBeVisible();
  await expect(page.getByRole("row", { name: /SO-1 / })).toBeVisible();
  await expect(page.getByRole("row", { name: /SO-3 / })).toHaveCount(0);

  await views.getByRole("link", { name: /Needs a visit/ }).click();
  await expect(page.getByRole("row", { name: /SO-5 / })).toBeVisible();
  await expect(page.getByRole("row", { name: /SO-3 / })).toHaveCount(0);
});

// Issue #236: the name of the job is in the list and in the heading of the order.
test("an order with a job name shows it in the list and in its heading", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/orders?view=all");
  await expect(page.getByRole("row", { name: /SO-3 / })).toContainText("Upstairs AC tune-up");
  await openOrder(page, "SO-3");
  await expect(page.getByRole("heading", { name: "Order SO-3: Upstairs AC tune-up", level: 1 })).toBeVisible();
});

// MVP-F6, done when 1, in the browser: each status shows only the steps its workflow allows.
for (const [number, status, mainStep, cancel] of [
  ["SO-1", "Requested", "Plan visit", "enabled"],
  ["SO-2", "Requested", "Confirm", "enabled"],
  ["SO-3", "Confirmed", null, "enabled"],
  ["SO-5", "Confirmed", "Plan visit", "enabled"],
  ["SO-6", "In progress", null, "disabled"],
  ["SO-7", "In progress", "Plan return visit", "enabled"],
  ["SO-8", "Completed", null, null],
  ["SO-12", "Cancelled", null, null],
  ["SO-13", "Closed", null, null],
] as const) {
  test(`${status} order ${number} shows ${mainStep ?? "no main step"} and ${cancel ? `cancelling ${cancel}` : "no cancelling"}`, async ({ page }) => {
    await openOrder(page, number);
    await expect(main(page).getByText(status, { exact: true }).first()).toBeVisible();
    for (const step of ["Confirm", "Plan visit", "Plan return visit"]) {
      await expect(main(page).getByRole("button", { name: step, exact: true })).toHaveCount(step === mainStep ? 1 : 0);
    }
    const more = main(page).getByRole("button", { name: "More actions" });
    if (!cancel) return expect(more).toHaveCount(0);
    await more.click();
    const item = page.getByRole("menuitem", { name: /Cancel order/ });
    if (cancel === "disabled") {
      await expect(item).toBeDisabled();
      await expect(main(page).getByText("A visit is running. It must end first", { exact: false })).toBeVisible();
    } else {
      await expect(item).toBeEnabled();
    }
  });
}

test("cancelling names the visits that go with it, asks who cancels, and needs a reason from the company", async ({ page }) => {
  const order = await freshRecord(page, "order", { customer: "Kim Moss", services: ["Camera check"], visit: { day: "weekday", time: "11:30", minutes: 30 } });
  await openFresh(page, order);
  await main(page).getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: /Cancel order/ }).click();
  const dialog = page.getByRole("dialog", { name: `Cancel order ${order.number}` });
  await expect(dialog.getByText("This is cancelled too")).toBeVisible();
  await expectNoAxeErrors(page);
  await dialog.getByLabel("Who cancels?").selectOption({ label: "We do" });
  await dialog.getByRole("button", { name: "Cancel order" }).click();
  await expect(dialog.getByText("Fill this in.")).toBeVisible();
  await dialog.getByLabel("Reason").fill("No technician this week");
  await dialog.getByRole("button", { name: "Cancel order" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(main(page).getByText("Cancelled: No technician this week")).toBeVisible();
  await expect(main(page).getByRole("button", { name: "More actions" })).toHaveCount(0);
});

test("an order without a visit plans one: a chosen time is held with its minutes, then the visit is planned", async ({ page }) => {
  const order = await freshRecord(page, "order", { customer: "Kim Moss", services: ["Drain cleaning"] });
  await openFresh(page, order);
  await main(page).getByRole("button", { name: "Plan visit", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: `Plan visit for order ${order.number}` });
  await expect(drawer.getByLabel("Duration")).toHaveValue("90");
  const times = drawer.getByRole("group", { name: "Free times" }).getByRole("button");
  await expect(times.first()).toBeVisible();
  await times.first().click();
  await expect(drawer.getByText(/Held for you: .+\. (10|9) min left\./)).toBeVisible();
  await times.nth(1).click();
  await expect(times.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expectNoAxeErrors(page);
  await drawer.getByRole("button", { name: "Plan visit" }).click();
  await expect(drawer).toHaveCount(0);
  await expect(main(page).getByRole("button", { name: "Plan visit", exact: true })).toHaveCount(0);
  await expect(main(page).getByText("Scheduled").first()).toBeVisible();
});

test("photos from the phone show, and HEIC is offered as a file", async ({ page }) => {
  await openOrder(page, "SO-8");
  await expect(page.getByRole("img", { name: "kitchen-sink.jpg" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Download water-heater.heic" })).toBeVisible();
  await expect(main(page).getByText("Shown after download")).toBeVisible();
  await expect(main(page).getByText("Payment of $50.00")).toBeVisible();
});

test("a specialist sees only the orders they made, and Finance cannot plan", async ({ page }) => {
  await signIn(page, "Specialist", "/t/alpha/orders?view=all");
  await expect(page.getByText("No orders here")).toBeVisible();
  await page.context().clearCookies();
  await openOrder(page, "SO-5", "Finance");
  await expect(main(page).getByRole("button", { name: "Plan visit", exact: true })).toHaveCount(0);
});

// #235, owner's decision 2026-12-19: an order is billed from its page before its visit is finished.
test("a confirmed order is billed before its visit is finished, and then offers no second invoice", async ({ page }) => {
  await openOrder(page, "SO-1");
  await expect(main(page).getByRole("link", { name: "Create invoice" })).toHaveCount(0);

  const order = await freshRecord(page, "order", { customer: "Jane Stone", services: ["Camera check", "Drain cleaning"], visit: { time: "13:30", minutes: 120 } });
  await openFresh(page, order);
  await main(page).getByRole("link", { name: "Create invoice" }).click();
  await expect(page.getByRole("heading", { name: "New invoice", level: 1 })).toBeVisible();
  await expect(page.getByText(/^Camera check · 1 · /)).toBeVisible();
  await expect(page.getByText(/^Drain cleaning · 1 · /)).toBeVisible();
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByRole("heading", { name: "Draft invoice", level: 1 })).toBeVisible();
  await expectNoAxeErrors(page);

  await openFresh(page, order);
  await expect(main(page).getByText("Confirmed").first()).toBeVisible();
  await expect(main(page).getByRole("region", { name: "Invoices and payments" }).getByRole("link", { name: "Draft" })).toBeVisible();
  await expect(main(page).getByRole("link", { name: "Create invoice" })).toHaveCount(0);
});
