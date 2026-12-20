import { describe, expect, it } from "vitest";
import { decodeImport, findSeparator, IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, parseCsv, readImportFile } from "./parse";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("decodeImport", () => {
  it("reads UTF-8 and drops a byte order mark", () => {
    expect(decodeImport(bytes("\uFEFFname\nJosé Núñez"))).toBe("name\nJosé Núñez");
  });

  it("reads Windows-1252 when the bytes are not UTF-8", () => {
    // "José" and "€5" as an older spreadsheet saves them: é is 0xE9, € is 0x80.
    expect(decodeImport(new Uint8Array([0x4a, 0x6f, 0x73, 0xe9, 0x2c, 0x80, 0x35]))).toBe("José,€5");
  });
});

describe("findSeparator", () => {
  it.each([
    ["name,phone,email\na,b,c", ","],
    ["name;phone;email\na;b;c", ";"],
    ["name\tphone\temail", "\t"],
    ["name|phone", "|"],
    // A comma inside quotes does not count.
    ['"Smith, John";phone\n', ";"],
    ["name", ","],
  ])("finds the separator of %j", (text, separator) => {
    expect(findSeparator(text)).toBe(separator);
  });
});

describe("parseCsv", () => {
  it("reads quoted cells with separators, doubled quotes and line breaks, and CRLF", () => {
    const text = 'name,note\r\n"Smith, John","He said ""hi""\nat the door"\r\nAnn,\r\n';
    expect(parseCsv(text, ",")).toEqual([
      { line: 1, cells: ["name", "note"] },
      { line: 2, cells: ["Smith, John", 'He said "hi"\nat the door'] },
      { line: 4, cells: ["Ann", ""] },
    ]);
  });

  it("leaves out empty rows but keeps the line numbers of the file", () => {
    expect(parseCsv("name\n\n;\nBo", ";")).toEqual([
      { line: 1, cells: ["name"] },
      { line: 4, cells: ["Bo"] },
    ]);
  });

  it("reads a last row without a line break", () => {
    expect(parseCsv("a,b\nc,d", ",").at(-1)).toEqual({ line: 2, cells: ["c", "d"] });
  });
});

describe("readImportFile", () => {
  it("gives the trimmed header and the rows", () => {
    expect(readImportFile(bytes(" Name ;Phone\nAnn;555\n"))).toEqual({
      ok: true,
      file: { header: ["Name", "Phone"], rows: [{ line: 2, cells: ["Ann", "555"] }] },
    });
  });

  it("refuses a file larger than 5 MB", () => {
    expect(readImportFile(new Uint8Array(IMPORT_MAX_BYTES + 1))).toEqual({ ok: false, problem: { code: "GUARD_FAILED", reason: "file_refused" } });
  });

  it("refuses an empty file", () => {
    expect(readImportFile(bytes("\n\n"))).toEqual({ ok: false, problem: { code: "GUARD_FAILED", reason: "file_refused" } });
  });

  it("takes 10,000 rows and refuses one more", () => {
    const file = (rows: number) => bytes(`name\n${"Ann\n".repeat(rows)}`);
    const most = readImportFile(file(IMPORT_MAX_ROWS));
    expect(most.ok && most.file.rows).toHaveLength(IMPORT_MAX_ROWS);
    expect(readImportFile(file(IMPORT_MAX_ROWS + 1))).toEqual({ ok: false, problem: { code: "GUARD_FAILED", reason: "too_many", details: { limit: IMPORT_MAX_ROWS } } });
  });
});
