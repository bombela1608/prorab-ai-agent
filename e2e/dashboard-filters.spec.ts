import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, scrollsSideways, signIn } from "./helpers";

// PILOT-F7.D25, with the mock API: the choice of period and location at the top of the start page. A period changes the
// numbers and the list New leads opens, a reload keeps the choice, and a member with one location has nothing to choose.

/** The least size of a touch target on the phone, as docs/ui asks. */
const TOUCH_PX = 44;

for (const width of [1280, 390]) {
  test(`a period changes the numbers and stays after a reload, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "Operations", "/t/alpha");
    const choice = page.getByRole("navigation", { name: "Period and location" });
    await expect(choice.getByRole("link", { name: "This month" })).toHaveAttribute("aria-current", "true");
    await expect(choice.getByRole("combobox", { name: "Location" })).toHaveValue("");

    const leadsOf = async (period: string) => {
      await choice.getByRole("link", { name: period }).click();
      await expect(page.getByRole("region", { name: period, exact: true }).first()).toBeVisible();
      const card = page.getByRole("region", { name: period, exact: true }).first().getByRole("link", { name: /^New leads/ });
      return { href: await card.getAttribute("href") };
    };
    const week = await leadsOf("This week");
    await expect(page).toHaveURL(/\?period=week$/);
    const quarter = await leadsOf("This quarter");
    await expect(page).toHaveURL(/\?period=quarter$/);
    // New leads open the leads created in the chosen period, so the number and the list agree.
    expect(week.href).toMatch(/^\/t\/alpha\/leads\?view=list&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}&step=created$/);
    expect(quarter.href).not.toBe(week.href);

    // Without the address the member's saved choice comes back.
    await page.goto("/t/alpha");
    await expect(choice.getByRole("link", { name: "This quarter" })).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("region", { name: "This quarter", exact: true }).first()).toBeVisible();

    // A location: the address keeps it, and New leads say they are of all locations.
    await choice.getByRole("combobox", { name: "Location" }).selectOption({ label: "South" });
    await expect(page).toHaveURL(/\?period=quarter&location=/);
    await expect(page.getByText("New leads: all locations")).toBeVisible();

    expect(await scrollsSideways(page)).toBe(false);
    if (width < 1024) {
      for (const link of await choice.getByRole("link").all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(TOUCH_PX);
    }
    await expectNoAxeErrors(page);
  });
}

test("a member with one location sees the periods but no location to choose", async ({ page }) => {
  await signIn(page, "Operations", "/t/alpha", "South");
  const choice = page.getByRole("navigation", { name: "Period and location" });
  await expect(choice.getByRole("link", { name: "This month" })).toBeVisible();
  await expect(choice.getByRole("combobox")).toHaveCount(0);
});

// #433: each number opens its list with the same period and location, and the list shows them as filters.
for (const width of [1280, 390]) {
  test(`each number opens its list with the period and location of the dashboard, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "Operations", "/t/alpha?period=quarter");
    const choice = page.getByRole("navigation", { name: "Period and location" });
    await choice.getByRole("combobox", { name: "Location" }).selectOption({ label: "South" });
    await expect(page).toHaveURL(/\?period=quarter&location=/);
    const location = new URL(page.url()).searchParams.get("location")!;
    const numbers = page.getByRole("region", { name: "This quarter", exact: true }).first();
    const card = (name: RegExp) => numbers.getByRole("link", { name });
    const activeOrders = Number((await card(/^Active orders/).innerText()).match(/\d+/)![0]);

    await card(/^Revenue/).click();
    await expect(page).toHaveURL(new RegExp(`/t/alpha/payments\\?from=\\d{4}-\\d{2}-\\d{2}&to=\\d{4}-\\d{2}-\\d{2}&location=${location}$`));
    await expect(page.getByText(/^Received from .+ to .+/)).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Location" })).toHaveValue(location);
    await expect(page.getByRole("link", { name: "All payments" })).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);
    await expectNoAxeErrors(page);

    await page.goBack();
    await card(/^Active orders/).click();
    await expect(page).toHaveURL(new RegExp(`/t/alpha/orders\\?view=all&status=ACTIVE&location=${location}$`));
    await expect(page.getByRole("combobox", { name: "Status" })).toHaveValue("ACTIVE");
    await expect(page.getByRole("combobox", { name: "Location" })).toHaveValue(location);
    // The orders of the list, a table row or a card on the phone, are as many as the number.
    const orders = width < 1024 ? page.getByRole("list", { name: "All" }).getByRole("listitem") : page.locator("main").getByRole("row").filter({ hasNot: page.getByRole("columnheader") });
    await expect(orders).toHaveCount(activeOrders);
    expect(await scrollsSideways(page)).toBe(false);
    // The count of a tab is of the same location, so it equals the list the tab opens.
    const toConfirm = page.getByRole("navigation", { name: "Views of the orders" }).getByRole("link", { name: /To confirm/ });
    const toConfirmCount = Number((await toConfirm.innerText()).match(/\d+/)?.[0] ?? "0");
    await toConfirm.click();
    await expect(page).toHaveURL(new RegExp(`view=toConfirm.*location=${location}`));
    const confirmRows = width < 1024 ? page.locator("main").getByRole("list").last().getByRole("listitem") : page.locator("main").getByRole("row").filter({ hasNot: page.getByRole("columnheader") });
    await expect(confirmRows).toHaveCount(toConfirmCount);
    await page.goBack();

    await page.goBack();
    await card(/^Unpaid/).click();
    await expect(page).toHaveURL(new RegExp(`/t/alpha/invoices\\?view=open&location=${location}$`));
    await expect(page.getByRole("combobox", { name: "Location" })).toHaveValue(location);
    expect(await scrollsSideways(page)).toBe(false);
  });
}
