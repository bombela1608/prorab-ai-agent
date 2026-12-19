import { describe, expect, it } from "vitest";
import { contentMatches, DOCX } from "./rules";

const bytes = (...values: (number | string)[]) => new Uint8Array(values.flatMap((value) => (typeof value === "string" ? [...value].map((char) => char.charCodeAt(0)) : [value])));

describe("contentMatches", () => {
  it("knows each allowed type by its first bytes", () => {
    expect(contentMatches("application/pdf", bytes("%PDF-1.4"))).toBe(true);
    expect(contentMatches("image/jpeg", bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(true);
    expect(contentMatches("image/png", bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a))).toBe(true);
    expect(contentMatches("image/heic", bytes(0, 0, 0, 24, "ftypheic"))).toBe(true);
    expect(contentMatches("image/heic", bytes(0, 0, 0, 24, "ftypmif1"))).toBe(true);
    expect(contentMatches(DOCX, bytes("PK", 3, 4, 20, 0))).toBe(true);
    expect(contentMatches("text/markdown", bytes("# Prices"))).toBe(true);
  });

  it("refuses content of another type or none", () => {
    expect(contentMatches("application/pdf", bytes(0x89, "PNG"))).toBe(false);
    expect(contentMatches("application/pdf", bytes("%PD"))).toBe(false);
    expect(contentMatches("image/jpeg", bytes("%PDF-"))).toBe(false);
    expect(contentMatches("image/png", new Uint8Array())).toBe(false);
    expect(contentMatches("image/heic", bytes(0, 0, 0, 24, "ftypisom"))).toBe(false);
    expect(contentMatches(DOCX, bytes("%PDF-1.4"))).toBe(false);
    expect(contentMatches("text/plain", bytes(0x89, "PNG", 0))).toBe(false);
  });
});
