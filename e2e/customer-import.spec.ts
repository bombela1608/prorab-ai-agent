import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { expectNoAxeErrors, signIn } from "./helpers";

// PILOT-F7, import of customers with the mock API: a file of Excel with Spanish column names and accents is read in the
// browser, its columns match by themselves, the preview marks the errors, and the import starts.

/** The page of a started import. Waiting for it shows a refused import at once, not as a missing result later. */
const JOB_PAGE = /\/customers\/import\/[0-9a-f-]{36}$/;

/** Windows-1252, as Excel saves "CSV": one byte for each of these letters. */
function windows1252(text: string): Buffer {
  const special: Record<string, number> = { "é": 0xe9, "í": 0xed, "ñ": 0xf1, "ó": 0xf3, "ú": 0xfa };
  return Buffer.from([...text].map((char) => special[char] ?? char.charCodeAt(0)));
}

test("an owner imports a file of Excel: columns, preview with errors, start", async ({ page }) => {
  const suffix = Date.now().toString(36);
  const number = String(1000 + Math.floor(Math.random() * 8999));
  const csv = [
    "Nombre;Teléfono;Correo;Notas;Fecha",
    `José Núñez ${suffix};(415) 555-${number};;"Perro en el patio; tocar";2021`,
    `;415 555 0199;;;2020`,
    `Sin Contacto ${suffix};;;;2019`,
  ].join("\r\n");

  await signIn(page, "Owner", "/t/alpha/customers");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Import customers" }).click();
  await expect(page.getByRole("heading", { name: "Import customers", level: 1 })).toBeVisible();
  await expectNoAxeErrors(page);

  await page.getByLabel("Choose a CSV file").setInputFiles({ name: "clientes.csv", mimeType: "application/vnd.ms-excel", buffer: windows1252(csv) });
  await expect(page.getByRole("heading", { name: "Columns of clientes.csv" })).toBeVisible();
  await expect(page.getByLabel("Field of the column Nombre")).toHaveValue("name");
  await expect(page.getByLabel("Field of the column Teléfono")).toHaveValue("phone");
  await expect(page.getByLabel("Field of the column Notas")).toHaveValue("note");
  await expect(page.getByLabel("Field of the column Fecha")).toHaveValue("");
  await expect(page.getByRole("row", { name: /Notas/ })).toContainText("Perro en el patio; tocar");
  await expectNoAxeErrors(page);

  await page.getByRole("button", { name: "Show preview" }).click();
  await expect(page.getByText("The file has 3 rows.")).toBeVisible();
  await expect(page.getByText("2 rows of the file will not be imported.")).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(`José Núñez ${suffix}`) })).toContainText(`(415) 555-${number}`);
  await expect(page.getByRole("row", { name: /^Row 3 / })).toContainText("The name is missing.");
  await expect(page.getByRole("row", { name: /^Row 4 / })).toContainText("Neither a phone nor an email.");
  await expectNoAxeErrors(page);

  await page.getByRole("button", { name: "Import 3 rows" }).click();
  await page.waitForURL(JOB_PAGE);
  const result = page.getByRole("region", { name: "Result" });
  await expect(result.getByRole("definition").nth(0)).toHaveText("1");
  await expect(result.getByRole("definition").nth(2)).toHaveText("2");
  await expectNoAxeErrors(page);
  await page.getByRole("link", { name: "Open the customers" }).click();
  await page.getByLabel("Search customers").fill(suffix);
  await expect(page.getByRole("row", { name: new RegExp(`José Núñez ${suffix}`) })).toBeVisible();
});

test("a file without a known name column: the name is chosen, and the corrected report is read the same way", async ({ page }) => {
  const suffix = Date.now().toString(36);
  const number = () => String(1000 + Math.floor(Math.random() * 8999));
  await signIn(page, "Owner", "/t/alpha/customers/import");
  const csv = `Who,Mobile\nAna ${suffix},415 555 ${number()}\n,415 555 ${number()}\n`;
  await page.getByLabel("Choose a CSV file").setInputFiles({ name: "phones.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.getByLabel("Field of the column Who")).toHaveValue("");
  await page.getByRole("button", { name: "Show preview" }).click();
  await expect(page.getByText("Choose the column of the name.")).toBeVisible();
  await page.getByLabel("Field of the column Who").selectOption("name");
  await page.getByRole("button", { name: "Show preview" }).click();
  await expect(page.getByRole("row", { name: new RegExp(`^Row 2 Ana ${suffix}`) })).toContainText("Ready");
  await page.getByRole("button", { name: "Import 2 rows" }).click();
  await page.waitForURL(JOB_PAGE);

  const result = page.getByRole("region", { name: "Result" });
  await expect(result.getByRole("definition").nth(2)).toHaveText("1");
  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download report" }).click();
  const report = await readFile((await (await downloading).path())!, "utf8");
  expect(report).toContain("3,The name is missing.,,");

  // The person writes the missing name into the report and imports it as it is.
  const corrected = report.replace("3,The name is missing.,,", `3,The name is missing.,Bo ${suffix},`);
  await page.getByRole("link", { name: "Import the corrected report" }).click();
  await page.getByLabel("Choose a CSV file").setInputFiles({ name: "import-report.csv", mimeType: "text/csv", buffer: Buffer.from(corrected) });
  await expect(page.getByLabel("Field of the column Who")).toHaveValue("name");
  await expect(page.getByLabel("Field of the column Mobile")).toHaveValue("phone");
  await expect(page.getByLabel("Field of the column Line")).toHaveValue("");
  await page.getByRole("button", { name: "Show preview" }).click();
  await page.getByRole("button", { name: "Import 1 rows" }).click();
  await page.waitForURL(JOB_PAGE);
  await expect(page.getByRole("region", { name: "Result" }).getByRole("definition").nth(0)).toHaveText("1");
  await expect(page.getByText("Every row was imported.")).toBeVisible();
});

test("a long import shows its progress, and can be left and opened again", async ({ page }) => {
  const suffix = Date.now().toString(36);
  // The customers of alpha are listed by name and shared by every test: "Zz" puts these thousand after the example
  // customers, so the first page of the list stays the same for the other tests.
  const rows = Array.from({ length: 1000 }, (_, index) => `Zz Bulk ${suffix} ${index},bulk${index}.${suffix}@example.com`);
  await signIn(page, "Owner", "/t/alpha/customers/import");
  await page.getByLabel("Choose a CSV file").setInputFiles({ name: "bulk.csv", mimeType: "text/csv", buffer: Buffer.from(["Name,Email", ...rows].join("\n")) });
  await page.getByRole("button", { name: "Show preview" }).click();
  await page.getByRole("button", { name: "Import 1,000 rows" }).click();
  await page.waitForURL(JOB_PAGE);
  await expect(page.getByRole("progressbar", { name: "Rows imported" })).toBeVisible();
  await expect(page.getByText("You can leave this page.")).toBeVisible();
  await expectNoAxeErrors(page);

  await page.goto("/t/alpha/customers/import");
  await page.getByRole("link", { name: "Open the last import" }).click();
  await expect(page.getByRole("region", { name: "Result" }).getByRole("definition").nth(0)).toHaveText("1,000", { timeout: 20_000 });
});
