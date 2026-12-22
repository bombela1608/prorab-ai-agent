import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F3, the knowledge part, with the mock API (src/mocks/knowledge.ts): the example documents of alpha, an upload
// that is read and then found, a failed file that says how to fix it, and withdrawing.

const KNOWLEDGE = "/t/alpha/settings/knowledge";
/** Each test uploads its own file, so tests that change documents never meet. */
const unique = () => `${Date.now()}-${Math.floor(Math.random() * 1000)}`;

const documents = (page: Page) => page.getByRole("table", { name: "Documents" });

async function upload(page: Page, audience: "Customers" | "Staff only", name: string, text: string) {
  await page.getByRole("radio", { name: new RegExp(`^${audience}`) }).check();
  const label = audience === "Customers" ? "Upload a document for customers" : "Upload a document for staff only";
  await page.getByLabel(label).setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await expect(page.getByText(`${name} was added.`)).toBeVisible();
}

async function ask(page: Page, question: string, as: "Customer" | "Staff") {
  await page.getByLabel("Question", { exact: true }).fill(question);
  await page.getByLabel("Ask as").selectOption({ label: as });
  await page.getByRole("button", { name: "Find passages" }).click();
}

test.beforeEach(async ({ page }) => {
  await signIn(page, "Owner", KNOWLEDGE);
});

test("lists the documents with their audience and status, and a failed one says how to fix it", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "Knowledge", level: 1 })).toBeVisible();
  const manual = documents(page).getByRole("row", { name: /Old manual/ });
  await expect(manual.getByText("Failed")).toBeVisible();
  await expect(manual.getByText(/Save it again from the program that made it/)).toBeVisible();
  await expect(documents(page).getByRole("row", { name: /Staff handbook/ }).getByText("Staff only")).toBeVisible();
  await expectNoAxeErrors(page);
});

test("asks who may read a document before the file can be chosen", async ({ page }) => {
  await expect(page.getByText("Choose who may read it, then choose the file.")).toBeVisible();
  await expect(page.getByLabel(/^Upload a document for/)).toHaveCount(0);
  await page.getByRole("radio", { name: /^Customers/ }).check();
  await expect(page.getByLabel("Upload a document for customers")).toBeAttached();
});

test("an uploaded file is read, then found as a customer; a staff file is never found as a customer", async ({ page }) => {
  const word = `parrots${unique().replace(/\D/g, "")}`;
  await upload(page, "Customers", `Pets ${word}.txt`, `We clean homes with ${word} and cats.`);
  await expect(documents(page).getByRole("row", { name: new RegExp(`Pets ${word}`) }).getByText("Ready")).toBeVisible({ timeout: 15_000 });
  await ask(page, `Do you clean homes with ${word}?`, "Customer");
  await expect(page.getByRole("list", { name: "Passages found" }).getByText(`Pets ${word}`)).toBeVisible();

  await upload(page, "Staff only", `Rules ${word}.txt`, `Staff feed the ${word} only after the visit.`);
  await expect(documents(page).getByRole("row", { name: new RegExp(`Rules ${word}`) }).getByText("Ready")).toBeVisible({ timeout: 15_000 });
  await ask(page, `feed ${word}`, "Customer");
  await expect(page.getByRole("list", { name: "Passages found" }).getByText(`Rules ${word}`)).toHaveCount(0);
  await ask(page, `feed ${word}`, "Staff");
  await expect(page.getByRole("list", { name: "Passages found" }).getByText(`Rules ${word}`)).toBeVisible();
});

test("a scanned file fails with the way to fix it, and a ready one can be withdrawn after asking", async ({ page }) => {
  const id = unique();
  await upload(page, "Customers", `Menu scanned ${id}.txt`, "text");
  const failed = documents(page).getByRole("row", { name: new RegExp(`Menu scanned ${id}`) });
  await expect(failed.getByText(/scan without text/)).toBeVisible({ timeout: 15_000 });
  await expect(failed.getByRole("button", { name: "Read again" })).toBeVisible();

  await upload(page, "Customers", `Hours ${id}.txt`, "Open on Mondays.");
  const ready = documents(page).getByRole("row", { name: new RegExp(`Hours ${id}`) });
  await expect(ready.getByText("Ready")).toBeVisible({ timeout: 15_000 });
  await ready.getByRole("button", { name: "Withdraw" }).click();
  await expect(page.getByRole("dialog").getByText(/AI stops using it at once/)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click();
  await expect(ready.getByText("Withdrawn")).toBeVisible();
});

test("takes a Markdown file that the system gives no type", async ({ page }) => {
  const id = unique();
  await page.getByRole("radio", { name: /^Customers/ }).check();
  // Playwright fills in a type from the name, so the file is dropped as a system without a type for Markdown gives it.
  const name = `Prices ${id}.md`;
  await page.getByLabel("Upload a document for customers").evaluate((input, fileName) => {
    const data = new DataTransfer();
    data.items.add(new File(["# Prices\n\nA visit costs $90."], fileName, { type: "" }));
    input.closest("label")!.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
  }, name);
  await expect(page.getByText(`${name} was added.`)).toBeVisible();
  await expect(documents(page).getByRole("row", { name: new RegExp(`Prices ${id}`) }).getByText("Ready")).toBeVisible({ timeout: 15_000 });
});

test("a document withdrawn in another tab is withdrawn again without an error", async ({ page }) => {
  const id = unique();
  await upload(page, "Customers", `Twice ${id}.txt`, "Open on Tuesdays.");
  const row = documents(page).getByRole("row", { name: new RegExp(`Twice ${id}`) });
  await expect(row.getByText("Ready")).toBeVisible({ timeout: 15_000 });

  const other = await page.context().newPage();
  await other.goto(KNOWLEDGE);
  await documents(other).getByRole("row", { name: new RegExp(`Twice ${id}`) }).getByRole("button", { name: "Withdraw" }).click();
  await other.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click();
  await expect(documents(other).getByRole("row", { name: new RegExp(`Twice ${id}`) }).getByText("Withdrawn")).toBeVisible();

  await row.getByRole("button", { name: "Withdraw" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click();
  await expect(page.getByText(`Twice ${id} was already withdrawn or changed.`, { exact: false })).toBeVisible();
  await expect(row.getByText("Withdrawn")).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("Try a question finds a customer passage with its document, and a staff one only as staff", async ({ page }) => {
    const tryIt = page.getByRole("region", { name: "Try a question" });
    await tryIt.scrollIntoViewIfNeeded();
    await ask(page, "How long is the warranty on parts?", "Customer");
    const found = page.getByRole("list", { name: "Passages found" });
    const warranty = found.getByRole("listitem").filter({ hasText: "Warranty policy" }).first();
    await expect(warranty.getByText("Every repair has a warranty of 12 months on parts and work.")).toBeVisible();
    await expect(warranty.getByText(/^Match \d+%$/)).toBeVisible();
    await expectNoAxeErrors(page);

    await ask(page, "Sundays emergencies office", "Customer");
    // The price list also names Sundays, so the answer has come before the handbook is looked for.
    await expect(found.getByText("Price list 2026")).toBeVisible();
    await expect(found.getByText("Staff handbook")).toHaveCount(0);
    await ask(page, "Sundays emergencies office", "Staff");
    await expect(found.getByText("Staff handbook")).toBeVisible();
    // Nothing on the page is wider than the phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});
