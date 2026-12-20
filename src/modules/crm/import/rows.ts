import { addressSchema, LOCATION_NAME_MAX } from "@/modules/company/location-input";
import { CRM_NAME_MAX, CRM_TEXT_MAX, normalContactEmail, normalPhone } from "../rules";

// The mapping of a customer import and the checks of its rows (PILOT-B9). Pure functions: the same checks as
// customerSave, so an imported customer is one that the form could have saved.

/** The fields of a row that the mapping names a column for. Name is required. */
export const IMPORT_FIELDS = ["name", "kind", "phone", "email", "address", "language", "accessNote", "note"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

/** The parts of an address, each in its own column. Country may be left out: the company's country is used. */
export const ADDRESS_PARTS = ["line1", "line2", "city", "region", "postalCode", "country"] as const;
type AddressPart = (typeof ADDRESS_PARTS)[number];

/** Longest language tag, as BCP 47 allows in practice (RFC 5646, 4.4.1). */
export const LANGUAGE_MAX = 35;

/** The value of `kind` that makes a company; any other value, also an empty one, makes a person. */
const COMPANY_KIND = "company";

/** The reasons a row is refused, as PILOT-B9 names them. */
export type RowReason = "name_missing" | "contact_missing" | "phone_invalid" | "email_invalid" | "address_incomplete" | "too_long";

/** For each field the index of its column in the file; for the address, the index of each part. */
export type Columns = Partial<Record<Exclude<ImportField, "address">, number>> & { address?: Partial<Record<AddressPart, number>> };

export type MappingProblem = { field: string[]; reason: "required" | "invalid" };

/**
 * The columns of `mapping` in the header of the file. `mapping` names a column for each field, and for `address` an
 * object with a column for each part, such as `{ "name": "Full name", "address": { "line1": "Street", "city": "City" } }`.
 * A field that is left out is not imported. Unknown fields, and columns that the header does not have, are problems.
 * With `missing: "empty"`, as the import job reads a file whose mapping was already checked, a column that the header
 * does not have is read as empty cells instead: each row then says what it lacks in the report.
 */
export function resolveMapping(
  header: readonly string[],
  mapping: unknown,
  missing: "problem" | "empty" = "problem",
): { ok: true; columns: Columns } | { ok: false; problems: MappingProblem[] } {
  if (!isRecord(mapping)) return { ok: false, problems: [{ field: ["mapping"], reason: "invalid" }] };
  const problems: MappingProblem[] = [];
  const columns: Columns = {};
  const columnOf = (name: unknown, field: string[]): number | undefined => {
    if (typeof name !== "string") problems.push({ field, reason: "invalid" });
    const index = typeof name === "string" ? header.indexOf(name.trim()) : -1;
    if (index < 0 && typeof name === "string" && missing === "problem") problems.push({ field, reason: "invalid" });
    return index < 0 ? undefined : index;
  };
  for (const [field, value] of Object.entries(mapping)) {
    if (value === null || value === undefined || value === "") continue;
    if (field === "address") {
      if (!isRecord(value)) {
        problems.push({ field: ["mapping", "address"], reason: "invalid" });
        continue;
      }
      const address: Partial<Record<AddressPart, number>> = {};
      for (const [part, name] of Object.entries(value)) {
        if (name === null || name === undefined || name === "") continue;
        if (!(ADDRESS_PARTS as readonly string[]).includes(part)) problems.push({ field: ["mapping", "address", part], reason: "invalid" });
        else address[part as AddressPart] = columnOf(name, ["mapping", "address", part]);
      }
      columns.address = address;
    } else if ((IMPORT_FIELDS as readonly string[]).includes(field)) {
      columns[field as Exclude<ImportField, "address">] = columnOf(value, ["mapping", field]);
    } else problems.push({ field: ["mapping", field], reason: "invalid" });
  }
  if (!("name" in mapping) || mapping.name === null || mapping.name === undefined || mapping.name === "") problems.push({ field: ["mapping", "name"], reason: "required" });
  return problems.length > 0 ? { ok: false, problems } : { ok: true, columns };
}

/** The problems of a mapping that do not need the file: a column for the name, known fields, names as text. */
export function mappingProblems(mapping: unknown): MappingProblem[] {
  const names: string[] = [];
  const collect = (value: unknown) => {
    if (typeof value === "string") names.push(value.trim());
    else if (isRecord(value)) Object.values(value).forEach(collect);
  };
  collect(mapping);
  const resolved = resolveMapping(names, mapping);
  return resolved.ok ? [] : resolved.problems;
}

/** A customer as a row gives it: phone and email already as they are compared (E.164, lower case). */
export type ImportedCustomer = {
  kind: "PERSON" | "COMPANY";
  displayName: string;
  phone: string | null;
  email: string | null;
  address: { line1: string; line2: string | null; city: string; region: string; postalCode: string; country: string } | null;
  accessNote: string | null;
  language: string | null;
  note: string | null;
};

/**
 * The customer of one row, or the reason it is refused. The checks are those of customerSave: a name, a phone or an
 * email, a possible phone of the company's country or with its own code, an email, and a whole address. An address
 * without a country gets `country`, the company's. When a row has several problems, the first in the order of
 * RowReason is given.
 */
export function checkRow(cells: readonly string[], columns: Columns, country: string): { ok: true; customer: ImportedCustomer } | { ok: false; reason: RowReason } {
  const cell = (index: number | undefined) => (index === undefined ? "" : unescapeCell((cells[index] ?? "").trim()));
  const name = cell(columns.name);
  if (!name) return refused("name_missing");
  const phoneText = cell(columns.phone);
  const emailText = cell(columns.email);
  const accessNote = cell(columns.accessNote);
  const note = cell(columns.note);
  const language = cell(columns.language);
  const parts = Object.fromEntries(ADDRESS_PARTS.map((part) => [part, cell(columns.address?.[part])])) as Record<AddressPart, string>;
  const tooLong =
    name.length > CRM_NAME_MAX ||
    phoneText.length > CRM_NAME_MAX ||
    accessNote.length > CRM_TEXT_MAX ||
    note.length > CRM_TEXT_MAX ||
    language.length > LANGUAGE_MAX ||
    ADDRESS_PARTS.some((part) => parts[part].length > LOCATION_NAME_MAX);
  if (tooLong) return refused("too_long");
  if (!phoneText && !emailText) return refused("contact_missing");
  const phone = phoneText ? normalPhone(phoneText, country) : null;
  if (phoneText && !phone) return refused("phone_invalid");
  const email = emailText ? normalContactEmail(emailText) : null;
  if (emailText && !email) return refused("email_invalid");
  let address: ImportedCustomer["address"] = null;
  if (ADDRESS_PARTS.some((part) => parts[part] !== "")) {
    const checked = addressSchema.safeParse({ ...parts, line2: parts.line2 || null, country: (parts.country || country).toUpperCase() });
    if (!checked.success) return refused("address_incomplete");
    address = { ...checked.data, line2: checked.data.line2 || null };
  }
  return {
    ok: true,
    customer: {
      kind: cell(columns.kind).toLowerCase() === COMPANY_KIND ? "COMPANY" : "PERSON",
      displayName: name,
      phone,
      email,
      address,
      // Kept also without an address: the import puts it where the customer keeps it, not lost here.
      accessNote: accessNote || null,
      language: language || null,
      note: note || null,
    },
  };
}

/** The apostrophe that the report puts before a cell a spreadsheet would run (./report). */
const ESCAPED_FORMULA = /^'(?=[=+\-@\t\r])/;

/** A cell as the person wrote it: a corrected report is uploaded again as it is, so its apostrophes are taken off. */
export const unescapeCell = (value: string) => value.replace(ESCAPED_FORMULA, "");

const refused = (reason: RowReason) => ({ ok: false as const, reason });

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
