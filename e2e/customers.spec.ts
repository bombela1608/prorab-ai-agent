import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// MVP-F6, part customers: the list and the page of a customer, with the mock API.

const unique = (name: string) => `${name} ${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
/** A US phone that no other test uses. */
const phone = () => `415 55${Math.floor(Math.random() * 10)} ${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}`;

async function addCustomer(page: Page, name: string, number: string, email?: string) {
  await page.getByRole("button", { name: "New customer" }).click();
  const drawer = page.getByRole("dialog", { name: "New customer" });
  await drawer.getByLabel("Name", { exact: true }).fill(name);
  await drawer.getByLabel("Phone").fill(number);
  if (email) await drawer.getByLabel("Email").fill(email);
  await drawer.getByRole("button", { name: "Save" }).click();
  return drawer;
}

test("the list finds customers by name and by a part of the phone", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/customers");
  await expect(page.getByRole("heading", { name: "Customers", level: 1 })).toBeVisible();
  await expect(page.getByRole("row", { name: /Jane Stone/ })).toContainText("(415) 555-0133");
  await expectNoAxeErrors(page);
  await page.getByLabel("Search customers").fill("0150");
  await expect(page.getByRole("row", { name: /Rachel Cole/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Jane Stone/ })).toHaveCount(0);
});

test("a new customer shows how the phone is saved, and opens on its own page", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/customers");
  const name = unique("Ana");
  await page.getByRole("button", { name: "New customer" }).click();
  const drawer = page.getByRole("dialog", { name: "New customer" });
  await drawer.getByLabel("Phone").fill("(415) 555-0142");
  await expect(drawer.getByText("Saved as +14155550142")).toBeVisible();
  await drawer.getByLabel("Phone").fill("12");
  await drawer.getByLabel("Name", { exact: true }).fill(name);
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(drawer.getByText("This is not a phone number.")).toBeVisible();
  await drawer.getByLabel("Phone").fill(phone());
  await drawer.getByRole("button", { name: "Add address" }).click();
  await drawer.getByLabel("Street and number").fill("4 Main St");
  await drawer.getByLabel("City").fill("Oakland");
  await drawer.getByLabel("State or region").fill("CA");
  await drawer.getByLabel("Postal code").fill("94601");
  await drawer.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  await expect(page.getByText("4 Main St, Oakland")).toBeVisible();
  await expectNoAxeErrors(page);
});

test("a phone of another customer names them and offers to open them", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/customers");
  const drawer = await addCustomer(page, unique("Dup"), "(415) 555-0133");
  await expect(drawer.getByText("This phone or email belongs to Jane Stone.")).toBeVisible();
  await drawer.getByRole("link", { name: "Open Jane Stone" }).click();
  await expect(page.getByRole("heading", { name: "Jane Stone", level: 1 })).toBeVisible();
});

test("the page of a customer has one history, orders, invoices and notes", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/customers");
  await page.getByRole("button", { name: "Rachel Cole" }).click();
  await expect(page.getByRole("heading", { name: "Rachel Cole", level: 1 })).toBeVisible();
  const views = page.getByRole("navigation", { name: "Views of the customer" });
  await expect(page.getByText("Lead created")).toBeVisible();
  await views.getByRole("link", { name: /Orders/ }).click();
  await expect(page).toHaveURL(/tab=orders/);
  await expect(page.getByRole("table", { name: "Orders" }).or(page.getByText("No orders yet."))).toBeVisible();
  await views.getByRole("link", { name: /Invoices/ }).click();
  await expect(page.getByRole("table", { name: "Invoices" }).or(page.getByText("No invoices yet."))).toBeVisible();
  await views.getByRole("link", { name: /Notes/ }).click();
  const note = unique("Gate code");
  await page.getByLabel("Note", { exact: true }).fill(note);
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByText(note)).toBeVisible();
  await views.getByRole("link", { name: /History/ }).click();
  // The note shows on the tab Notes too: wait until History itself has loaded, or axe looks at a page in the middle of
  // the navigation, whose title is being replaced (#93).
  await expect(page).not.toHaveURL(/tab=/);
  await expect(page.getByText("Lead created")).toBeVisible();
  await expect(page.getByText(note)).toBeVisible();
  await expectNoAxeErrors(page);
});

test("a note field is empty after a save, also when the customer has more notes than one page shows", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/customers");
  const name = unique("Nora Notes");
  await addCustomer(page, name, phone());
  await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
  const id = page.url().split("/").at(-1)!;
  // 50 notes fill the first page of the list, so adding one does not change its length.
  await page.evaluate(async (customerId) => {
    for (let index = 0; index < 50; index += 1) {
      await fetch("/t/alpha/graphql", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({
          query: "mutation($subject: SubjectInput!, $body: String!) { noteAdd(subject: $subject, body: $body) { note { id } } }",
          variables: { subject: { type: "CUSTOMER", id: customerId }, body: `Old note ${index}` },
        }),
      });
    }
  }, id);
  await page.goto(`/t/alpha/customers/${id}?tab=notes`);
  const note = unique("Gate code");
  await page.getByLabel("Note", { exact: true }).fill(note);
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByText(note)).toBeVisible();
  await expect(page.getByLabel("Note", { exact: true })).toHaveValue("");
});

test("editing a customer keeps the contacts the form does not show, and the names of contacts", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/customers");
  const name = unique("Mira Messenger");
  const number = `+1415556${String(Math.floor(Math.random() * 1e4)).padStart(4, "0")}`;
  // A messenger contact and a contact with a name come from conversations and imports, not from this form.
  const send = (query: string, variables: Record<string, unknown>) =>
    page.evaluate(
      async ([text, values]) =>
        (
          await fetch("/t/alpha/graphql", {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
            body: JSON.stringify({ query: text, variables: values }),
          })
        ).json(),
      [query, variables] as const,
    );
  const contacts = [
    { kind: "PHONE", value: number, name: "Office manager", isPrimary: true },
    { kind: "MESSENGER", value: "wa:mira", name: null, isPrimary: true },
  ];
  const created = await send("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }", { input: { kind: "PERSON", displayName: name, contacts } });
  const id = created.data.customerSave.customer.id as string;

  await page.goto(`/t/alpha/customers/${id}`);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const drawer = page.getByRole("dialog", { name: `Edit ${name}` });
  await drawer.getByLabel("Name", { exact: true }).fill(`${name} Jr`);
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").getByText(`${name} Jr is saved.`)).toBeVisible();

  const read = await send("query($id: ID!) { customer(id: $id) { contacts { kind value name } } }", { id });
  expect(read.data.customer.contacts).toEqual([
    { kind: "PHONE", value: number, name: "Office manager" },
    { kind: "MESSENGER", value: "wa:mira", name: null },
  ]);
});

test("a customer without open orders is archived and leaves the list", async ({ page }) => {
  await signIn(page, "Owner", "/t/alpha/customers");
  const name = unique("Leaving");
  await addCustomer(page, name, phone());
  await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await page.getByRole("dialog", { name: `Archive ${name}?` }).getByRole("button", { name: "Archive" }).click();
  await page.waitForURL(/\/customers$/);
  await expect(page.getByRole("status").getByText(`${name} is archived.`)).toBeVisible();
  await page.getByLabel("Search customers").fill(name);
  await expect(page.getByText("No customers match the search.")).toBeVisible();
});

for (const width of [1280, 390]) {
  test(`two customers are merged after seeing what moves, and the one that stays keeps both phones, at ${width} px (PILOT-F7.5)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page, "Owner", "/t/alpha/customers");
    const kept = unique("Maria");
    const other = unique("Mia");
    const otherPhone = phone();
    // A long email has no place to break, so it shows whether the comparison fits a phone.
    await addCustomer(page, other, otherPhone, `mia.perez.gonzalez.rentals.${Date.now()}@silverlake-apartments.example`);
    await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
    const otherUrl = page.url();
    await page.goto("/t/alpha/customers");
    await addCustomer(page, kept, phone());
    await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
    const keptUrl = page.url();
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Merge with another customer" }).click();
    const dialog = page.getByRole("dialog", { name: "Merge two customers" });
    await dialog.getByLabel("Customer to merge with").fill(other);
    await dialog.getByRole("option", { name: new RegExp(other) }).click();
    const table = dialog.getByRole("table", { name: "What stays and what moves" });
    await expect(table.getByRole("row", { name: /Name/ })).toContainText(kept);
    await expect(table.getByRole("row", { name: /Phone/ })).toContainText("is added");
    await expect(table.getByRole("row", { name: /Email/ })).toContainText("silverlake-apartments.example · is added");
    await expect(dialog.getByText(`This cannot be undone. The name ${other} is kept as a note.`)).toBeVisible();
    // The comparison fits the dialog, also on a phone: nothing scrolls sideways.
    expect(await table.evaluate((element) => element.scrollWidth <= (element.closest("[role=dialog]") as HTMLElement).clientWidth)).toBe(true);
    await expectNoAxeErrors(page);
    // Swapping makes the other one stay; swapping back keeps this one.
    await dialog.getByRole("button", { name: "Swap" }).click();
    await expect(table.getByRole("row", { name: /Name/ })).toContainText(`${other}${kept}`);
    await dialog.getByRole("button", { name: "Swap" }).click();
    await dialog.getByRole("button", { name: "Merge customers" }).click();
    await expect(page.getByRole("status").getByText(`${other} is merged into ${kept}.`)).toBeVisible();
    expect(page.url()).toBe(keptUrl);
    await expect(page.getByRole("heading", { name: "Contacts" }).locator("..").getByText(/\(415\) 55/)).toHaveCount(2);
    // The address of the merged customer opens the one that stays, on the same tab (PILOT-B9).
    await page.goto(`${otherUrl}?tab=notes`);
    await expect(page).toHaveURL(`${keptUrl}?tab=notes`);
    await expect(page.getByRole("heading", { level: 1, name: kept })).toBeVisible();
    await page.goto("/t/alpha/customers");
    await page.getByLabel("Search customers").fill(other);
    await expect(page.getByText("No customers match the search.")).toBeVisible();
  });
}

test("a specialist, who changes only own customers, is not offered to merge (PILOT-F7.5)", async ({ page }) => {
  await signIn(page, "Specialist", "/t/alpha/customers");
  // A specialist sees only own customers: the empty list has its own "New customer" too.
  await page.getByRole("button", { name: "New customer" }).first().click();
  const drawer = page.getByRole("dialog", { name: "New customer" });
  await drawer.getByLabel("Name", { exact: true }).fill(unique("Sol"));
  await drawer.getByLabel("Phone").fill(phone());
  await drawer.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Edit" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Merge with another customer" })).toHaveCount(0);
});

for (const [role, sees, manages] of [
  ["Owner", true, true],
  ["Finance", true, false],
  ["HR", false, false],
] as const) {
  test(`${role} ${sees ? (manages ? "adds customers" : "reads customers only") : "does not find the customers"}`, async ({ page }) => {
    await signIn(page, role, "/t/alpha/customers");
    const menu = page.getByRole("navigation", { name: "Main menu" });
    if (!sees) {
      await expect(menu.getByRole("link", { name: "Customers" })).toHaveCount(0);
      await expect(page.getByText("This no longer exists, or you have no access.")).toBeVisible();
      return;
    }
    await expect(menu.getByRole("link", { name: "Customers" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New customer" })).toHaveCount(manages ? 1 : 0);
  });
}
