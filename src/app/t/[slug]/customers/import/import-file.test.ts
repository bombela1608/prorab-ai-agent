import { describe, expect, it } from "vitest";
import { exampleOf, guessTargets, mappingOf, PREVIEW_ROWS, previewOf, readFile, withSaved, type Target } from "./import-file";

// PILOT-F7, import in the browser: columns with known names match by themselves, in English and Spanish; files of
// Excel and of Google Sheets, with accents and commas in the cells, are read correctly (Done when 3); the preview shows
// 20 rows as they will be saved, with the errors marked.

const utf8 = (text: string) => new TextEncoder().encode(text);
/** Windows-1252, as Excel saves "CSV (Comma delimited)": one byte for each of these letters. */
function windows1252(text: string): Uint8Array {
  const special: Record<string, number> = { "á": 0xe1, "é": 0xe9, "í": 0xed, "ñ": 0xf1, "ó": 0xf3, "ú": 0xfa, "Á": 0xc1, "É": 0xc9 };
  return Uint8Array.from([...text].map((char) => special[char] ?? char.charCodeAt(0)));
}

function read(bytes: Uint8Array) {
  const result = readFile(bytes);
  if (!result.ok) throw new Error(`refused: ${result.problem.reason}`);
  return result.file;
}

describe("columns with known names", () => {
  it("match by themselves, in English", () => {
    expect(guessTargets(["Full Name", "Mobile", "E-mail", "Street Address", "City", "State", "ZIP Code", "Remarks", "Since"])).toEqual([
      "name", "phone", "email", "address.line1", "address.city", "address.region", "address.postalCode", "note", null,
    ]);
  });

  it("match by themselves, in Spanish, with or without accents", () => {
    expect(guessTargets(["Nombre", "Teléfono", "Correo electrónico", "Dirección", "Ciudad", "Código postal", "País", "Idioma", "Observaciones"])).toEqual([
      "name", "phone", "email", "address.line1", "address.city", "address.postalCode", "address.country", "language", "note",
    ]);
    expect(guessTargets(["NOMBRE", "telefono", "Celular"])).toEqual(["name", "phone", null]);
  });

  it("give each field to the first column only", () => {
    expect(guessTargets(["Phone", "Mobile"])).toEqual(["phone", null]);
  });
});

describe("the mapping", () => {
  it("names the column of each field, and of each part of the address", () => {
    const header = ["Full Name", "Mobile", "Street", "City", "Since"];
    const targets: (Target | null)[] = ["name", "phone", "address.line1", "address.city", null];
    expect(mappingOf(header, targets)).toEqual({ name: "Full Name", phone: "Mobile", address: { line1: "Street", city: "City" } });
  });
});

describe("files of spreadsheets", () => {
  it("reads a file of Excel in Windows-1252 with semicolons, accents and a comma in a cell", () => {
    const file = read(windows1252('Nombre;Teléfono;Notas\r\nJosé Núñez;(415) 555-0100;"Perro en el patio, tocar el timbre"\r\nÁngela Ruíz;415 555 0101;\r\n'));
    expect(file.header).toEqual(["Nombre", "Teléfono", "Notas"]);
    expect(file.rows.map((row) => row.cells)).toEqual([
      ["José Núñez", "(415) 555-0100", "Perro en el patio, tocar el timbre"],
      ["Ángela Ruíz", "415 555 0101", ""],
    ]);
  });

  it("reads a file of Excel saved as CSV UTF-8, with its byte order mark", () => {
    const file = read(utf8('\uFEFFName,Phone\r\nZoë Brontë,415 555 0102\r\n'));
    expect(file.header).toEqual(["Name", "Phone"]);
    expect(file.rows[0].cells).toEqual(["Zoë Brontë", "415 555 0102"]);
  });

  it("reads a file of Google Sheets: UTF-8, commas, quotes and a line break in a cell", () => {
    const file = read(utf8('Name,Email,Address,Notes\nMaría O\'Neil,maria@example.com,"12 Main St, Apt 4","Dog in the yard\nUse the ""side"" gate"\n'));
    expect(file.rows[0].cells).toEqual(["María O'Neil", "maria@example.com", "12 Main St, Apt 4", 'Dog in the yard\nUse the "side" gate']);
    expect(exampleOf(file, 2)).toBe("12 Main St, Apt 4");
  });

  it("refuses a file without a header", () => {
    expect(readFile(utf8(""))).toEqual({ ok: false, problem: { code: "GUARD_FAILED", reason: "file_refused" } });
  });
});

describe("the preview", () => {
  const lines = Array.from({ length: 25 }, (_, index) => `Customer ${index + 1},415 555 ${String(1000 + index)}`);
  const csv = ["Name,Phone", "Ana Pérez,(415) 555-0100", ",415 555 0199", "No Contact,", "Bad Phone,12", ...lines].join("\n");

  it("shows 20 rows as they will be saved, with the errors marked, and counts the refused rows of the file", () => {
    const file = read(utf8(csv));
    const preview = previewOf(file, guessTargets(file.header), "US")!;
    expect(preview.rows).toHaveLength(PREVIEW_ROWS);
    expect(preview.rows[0]).toMatchObject({ line: 2, ok: true, customer: { displayName: "Ana Pérez", phone: "+14155550100" } });
    expect(preview.rows.slice(1, 4).map((row) => (row.ok ? "ok" : row.reason))).toEqual(["name_missing", "contact_missing", "phone_invalid"]);
    expect(preview.refused).toBe(3);
  });

  it("needs a column for the name", () => {
    const file = read(utf8(csv));
    expect(previewOf(file, [null, "phone"], "US")).toBeNull();
  });
});

describe("a corrected report", () => {
  it("is read with the fields chosen for the file, and its added columns are left out", () => {
    const header = ["Line", "Reason", "Who", "Mobile", "Since"];
    const saved = { Who: "name", Mobile: "phone" } as const;
    expect(withSaved(header, guessTargets(header), saved)).toEqual([null, null, "name", "phone", null]);
  });

  it("keeps a choice of the person over a guess of the same field", () => {
    const header = ["Name", "Company"];
    expect(withSaved(header, guessTargets(header), { Company: "name" })).toEqual([null, "name"]);
    expect(withSaved(header, guessTargets(header), null)).toEqual(["name", null]);
  });
});
