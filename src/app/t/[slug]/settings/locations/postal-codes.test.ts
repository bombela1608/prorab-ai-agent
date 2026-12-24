import { describe, expect, it } from "vitest";
import { areaOf, checkCodes, codesOfOthers, splitPasted, tooMany, type AreaRow } from "./postal-codes";

// PILOT-F8.3 (#454): the postal codes of a location are pasted as a list; wrong ones are marked.

describe("splitPasted", () => {
  it("reads lines, commas, semicolons and tabs, cleans each code and keeps it once, in order", () => {
    expect(splitPasted(" 98101\n98102, 98103;98104\t98101\n\n", "US")).toEqual(["98101", "98102", "98103", "98104"]);
  });

  it("splits ZIP codes separated by spaces, but keeps the space inside other codes", () => {
    expect(splitPasted("98101 98102  98103-1234 9810", "US")).toEqual(["98101", "98102", "98103-1234", "9810"]);
    expect(splitPasted("sw1a  1aa, 1234 ab", "GB")).toEqual(["SW1A 1AA", "1234 AB"]);
  });

  it("gives a Canadian code its space, so the customer's code is found", () => {
    expect(splitPasted("k1a0b1\nK1A 0B2", "ca")).toEqual(["K1A 0B1", "K1A 0B2"]);
  });

  it("reads nothing from an empty field", () => {
    expect(splitPasted(" \n , ", "US")).toEqual([]);
  });
});

describe("checkCodes", () => {
  const none = new Map<string, string>();

  it("marks a code that is not a ZIP code, a ZIP+4, and a code too long", () => {
    expect(checkCodes(["98101", "9810", "ABCDE", "98101-1234", "1234567890123"], "US", none).map((entry) => entry.problem)).toEqual([null, "format", "format", "zip4", "too_long"]);
  });

  it("marks a Canadian code in another form, and in other countries only odd characters", () => {
    expect(checkCodes(["K1A 0B1", "K1A-0B1"], "CA", none).map((entry) => entry.problem)).toEqual([null, "format"]);
    expect(checkCodes(["SW1A 1AA", "10115", "75-001", "#12"], "GB", none).map((entry) => entry.problem)).toEqual([null, null, null, "format"]);
  });

  it("marks a code another location lists, with its name", () => {
    expect(checkCodes(["98101", "98102"], "US", new Map([["98102", "South"]]))).toEqual([
      { code: "98101", problem: null },
      { code: "98102", problem: "taken", takenBy: "South" },
    ]);
  });

  it("counts too many codes", () => {
    expect(tooMany(Array.from({ length: 1000 }, (_, index) => String(index)))).toBe(false);
    expect(tooMany(Array.from({ length: 1001 }, (_, index) => String(index)))).toBe(true);
  });
});

describe("areas of a location", () => {
  const area = (id: string, name: string, location: AreaRow["location"], postalCodes: string[]): AreaRow => ({ id, version: 1, name, location, postalCodes });
  const north = { id: "n", name: "North" };
  const south = { id: "s", name: "South" };
  const old = { id: "o", name: "Old", archivedAt: "2026-12-01T00:00:00Z" };
  const areas = [area("2", "West side", north, ["98103"]), area("1", "Downtown", north, ["98101"]), area("3", "South", south, ["98104"]), area("4", "Old", old, ["98105"])];

  it("edits the first area of the location by name", () => {
    expect(areaOf(areas, "n")?.id).toBe("1");
    expect(areaOf(areas, "x")).toBeNull();
  });

  it("knows the codes of other locations, without archived ones", () => {
    expect([...codesOfOthers(areas, "n")]).toEqual([["98104", "South"]]);
    expect([...codesOfOthers(areas, "s")]).toEqual([
      ["98103", "North"],
      ["98101", "North"],
    ]);
  });
});
