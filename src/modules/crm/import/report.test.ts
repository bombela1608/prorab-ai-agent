import { describe, expect, it } from "vitest";
import { importReport } from "./report";

// The report of PILOT-B9: no cell that a spreadsheet would run as a formula, except a plain phone.

const HEADER = ["Name", "Phone", "Email"];
const PHONE = 1;

/** The cells of the report, without the line and the reason, by row, read back from its text. */
function cellsOf(cells: string[], reason: "phone_invalid" | "known" = "phone_invalid"): string[][] {
  const text = new TextDecoder().decode(importReport(HEADER, [{ line: 2, reason, cells }], PHONE)).replace(/^\uFEFF/, "");
  return text
    .trim()
    .split("\r\n")
    .map((line) => line.split(",").slice(2));
}

describe("importReport", () => {
  it.each([
    ["=", "=1+1"],
    ["+", "+SUM(A1)"],
    ["-", "-2+3"],
    ["@", "@SUM(A1)"],
  ])("escapes a cell that starts with %s", (_, cell) => {
    expect(cellsOf([cell, "", ""])[1][0]).toBe(`'${cell}`);
  });

  it("escapes a cell that starts with a tab or a carriage return", () => {
    const text = new TextDecoder().decode(importReport(HEADER, [{ line: 2, reason: "email_invalid", cells: ["\t=1+1", "", "\r@x"] }], PHONE));
    expect(text).toContain(`'\t=1+1`);
    expect(text).toContain(`"'\r@x"`);
  });

  it("keeps a plain phone, but escapes a refused phone that is a formula", () => {
    expect(cellsOf(["Ann", "+1 (206) 555-0133", ""])[1][1]).toBe("+1 (206) 555-0133");
    expect(cellsOf(["Ann", "-206.555.0133", ""])[1][1]).toBe("-206.555.0133");
    expect(cellsOf(["Ann", "=1+1", ""])[1][1]).toBe("'=1+1");
    expect(cellsOf(["Ann", "@SUM(A1)", ""])[1][1]).toBe("'@SUM(A1)");
    expect(cellsOf(["Ann", "+1 =HYPERLINK(1)", ""])[1][1]).toBe("'+1 =HYPERLINK(1)");
  });

  it("escapes the header, also of the phone column", () => {
    const text = new TextDecoder().decode(importReport(["=Name", "+1", "Email"], [], PHONE)).replace(/^\uFEFF/, "");
    expect(text.trim()).toBe("Line,Reason,'=Name,'+1,Email");
  });
});
