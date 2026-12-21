import { describe, expect, it } from "vitest";
import { mergeRows, mergeWarning, type MergeSide } from "./merge-rows";

// PILOT-F7, Customers: "Merge" shows both customers side by side, with what moves and which values stay.

const usd = (amount: string) => ({ amount, currency: "USD" });
const maria: MergeSide = {
  id: "a",
  displayName: "Maria Perez",
  contacts: [
    { kind: "PHONE", value: "+14155550100", isPrimary: true },
    { kind: "EMAIL", value: "maria@example.com", isPrimary: true },
  ],
  addresses: [{}],
  balance: usd("12000"),
  orders: 7,
};
const short: MergeSide = {
  id: "b",
  displayName: "M. Perez",
  contacts: [
    { kind: "PHONE", value: "+14155550133", isPrimary: true },
    { kind: "EMAIL", value: "Maria@Example.com", isPrimary: true },
  ],
  addresses: [],
  balance: usd("4000"),
  orders: 2,
};

describe("mergeRows", () => {
  it("shows the values that stay, and what the other customer adds or moves", () => {
    expect(mergeRows(maria, short).map((row) => [row.label, row.stays, row.merged])).toEqual([
      ["Name", "Maria Perez", "M. Perez"],
      ["Phone", "(415) 555-0100", "(415) 555-0133 · is added"],
      ["Email", "maria@example.com", "Maria@Example.com · already there"],
      ["Addresses", "1", "0"],
      ["Orders", "7", "2 · move"],
      ["Balance", "$120.00", "$40.00 · is added"],
    ]);
  });

  it("leaves out the orders for a person who may not read them, and a kind of contact neither has", () => {
    const rows = mergeRows({ ...maria, orders: null, contacts: [] }, { ...short, contacts: [] });
    expect(rows.map((row) => row.key)).toEqual(["name", "addresses", "balance"]);
  });

  it("says that it cannot be undone, and that a differing name is kept as a note", () => {
    expect(mergeWarning(maria, short)).toBe("This cannot be undone. The name M. Perez is kept as a note.");
    expect(mergeWarning(maria, { ...short, displayName: " Maria Perez " })).toBe("This cannot be undone.");
  });
});
