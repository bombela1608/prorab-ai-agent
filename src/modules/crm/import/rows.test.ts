import { describe, expect, it } from "vitest";
import { CRM_NAME_MAX, CRM_TEXT_MAX } from "../rules";
import { checkRow, LANGUAGE_MAX, mappingProblems, resolveMapping, unescapeCell, type Columns } from "./rows";

const HEADER = ["Name", "Type", "Phone", "Email", "Street", "Unit", "City", "State", "ZIP", "Country", "Language", "Gate code", "Notes"];
const MAPPING = {
  name: "Name",
  kind: "Type",
  phone: "Phone",
  email: "Email",
  address: { line1: "Street", line2: "Unit", city: "City", region: "State", postalCode: "ZIP", country: "Country" },
  language: "Language",
  accessNote: "Gate code",
  note: "Notes",
};

const columns = (): Columns => {
  const resolved = resolveMapping(HEADER, MAPPING);
  if (!resolved.ok) throw new Error(JSON.stringify(resolved.problems));
  return resolved.columns;
};

/** A row of HEADER, with the given cells changed. */
const row = (changes: Partial<Record<(typeof HEADER)[number], string>> = {}) => {
  const values: Record<string, string> = {
    Name: "Ann Lee",
    Type: "",
    Phone: "(206) 555-0133",
    Email: "Ann@Example.com",
    Street: "1 Pine St",
    Unit: "",
    City: "Seattle",
    State: "WA",
    ZIP: "98101",
    Country: "",
    Language: "en",
    "Gate code": "1234",
    Notes: "Dog in the yard",
    ...changes,
  };
  return HEADER.map((name) => values[name]);
};

describe("resolveMapping", () => {
  it("finds the column of each field and each address part", () => {
    expect(columns()).toEqual({
      name: 0,
      kind: 1,
      phone: 2,
      email: 3,
      address: { line1: 4, line2: 5, city: 6, region: 7, postalCode: 8, country: 9 },
      language: 10,
      accessNote: 11,
      note: 12,
    });
  });

  it("needs a column for the name", () => {
    expect(resolveMapping(HEADER, { phone: "Phone" })).toEqual({ ok: false, problems: [{ field: ["mapping", "name"], reason: "required" }] });
  });

  it("names a column that the file does not have, and an unknown field", () => {
    expect(resolveMapping(HEADER, { name: "Full name", fax: "Fax", address: { street: "Street" } })).toEqual({
      ok: false,
      problems: [
        { field: ["mapping", "name"], reason: "invalid" },
        { field: ["mapping", "fax"], reason: "invalid" },
        { field: ["mapping", "address", "street"], reason: "invalid" },
      ],
    });
  });

  it("refuses a mapping that is not an object", () => {
    expect(resolveMapping(HEADER, ["Name"])).toEqual({ ok: false, problems: [{ field: ["mapping"], reason: "invalid" }] });
  });
});

describe("checkRow", () => {
  it("gives the customer of a row, with phone and email as they are compared and the company's country", () => {
    expect(checkRow(row(), columns(), "US")).toEqual({
      ok: true,
      customer: {
        kind: "PERSON",
        displayName: "Ann Lee",
        phone: "+12065550133",
        email: "ann@example.com",
        address: { line1: "1 Pine St", line2: null, city: "Seattle", region: "WA", postalCode: "98101", country: "US" },
        accessNote: "1234",
        language: "en",
        note: "Dog in the yard",
      },
    });
  });

  it("makes a company only for the kind company, and keeps a country of the row", () => {
    const result = checkRow(row({ Type: " Company ", Country: "ca", Phone: "+1 604 555 0199" }), columns(), "US");
    expect(result.ok && result.customer.kind).toBe("COMPANY");
    expect(result.ok && result.customer.address?.country).toBe("CA");
    expect(checkRow(row({ Type: "client" }), columns(), "US")).toMatchObject({ ok: true, customer: { kind: "PERSON" } });
  });

  it("takes a row with only a phone or only an email, and no address", () => {
    const onlyPhone = checkRow(row({ Email: "", Street: "", City: "", State: "", ZIP: "" }), columns(), "US");
    expect(onlyPhone).toMatchObject({ ok: true, customer: { email: null, address: null } });
    expect(checkRow(row({ Phone: "" }), columns(), "US")).toMatchObject({ ok: true, customer: { phone: null } });
  });

  it.each([
    ["name_missing", { Name: "  " }],
    ["contact_missing", { Phone: "", Email: " " }],
    ["phone_invalid", { Phone: "12" }],
    ["email_invalid", { Email: "ann at example" }],
    ["address_incomplete", { City: "" }],
    ["address_incomplete", { Street: "", City: "", State: "", ZIP: "", Country: "CA" }],
    ["address_incomplete", { Country: "USA" }],
    ["too_long", { Name: "a".repeat(CRM_NAME_MAX + 1) }],
    ["too_long", { Notes: "a".repeat(CRM_TEXT_MAX + 1) }],
    ["too_long", { "Gate code": "a".repeat(CRM_TEXT_MAX + 1) }],
    ["too_long", { Language: "a".repeat(LANGUAGE_MAX + 1) }],
    ["too_long", { Street: "a".repeat(CRM_NAME_MAX + 1) }],
  ])("refuses a row with %s", (reason, changes) => {
    expect(checkRow(row(changes), columns(), "US")).toEqual({ ok: false, reason });
  });

  it("gives the first problem when a row has several", () => {
    expect(checkRow(row({ Name: "", Phone: "", Email: "" }), columns(), "US")).toEqual({ ok: false, reason: "name_missing" });
    expect(checkRow(row({ Phone: "12", Email: "bad" }), columns(), "US")).toEqual({ ok: false, reason: "phone_invalid" });
  });

  it("reads a short row as empty cells", () => {
    expect(checkRow(["Ann Lee", "", "", "ann@example.com"], columns(), "US")).toMatchObject({ ok: true, customer: { address: null, note: null } });
  });
});

describe("mappingProblems", () => {
  it("checks a mapping without the file", () => {
    expect(mappingProblems(MAPPING)).toEqual([]);
    expect(mappingProblems({ phone: "Phone" })).toEqual([{ field: ["mapping", "name"], reason: "required" }]);
    expect(mappingProblems({ name: 3, fax: "Fax" })).toEqual([
      { field: ["mapping", "name"], reason: "invalid" },
      { field: ["mapping", "fax"], reason: "invalid" },
    ]);
  });
});

describe("resolveMapping with missing columns read as empty", () => {
  it("leaves out a column that the header does not have", () => {
    expect(resolveMapping(["Name"], { name: "Name", phone: "Phone" }, "empty")).toEqual({ ok: true, columns: { name: 0 } });
    expect(resolveMapping(["Phone"], { name: "Name" }, "empty")).toEqual({ ok: true, columns: {} });
  });
});

describe("unescapeCell", () => {
  it("takes off the apostrophe that the report put before a formula, and only that one", () => {
    expect(unescapeCell("'=SUM(A1)")).toBe("=SUM(A1)");
    expect(unescapeCell("'@home")).toBe("@home");
    expect(unescapeCell("'\tTab")).toBe("\tTab");
    expect(unescapeCell("'\rReturn")).toBe("\rReturn");
    expect(unescapeCell("'Neill")).toBe("'Neill");
    expect(unescapeCell("O'Neill")).toBe("O'Neill");
  });
});
