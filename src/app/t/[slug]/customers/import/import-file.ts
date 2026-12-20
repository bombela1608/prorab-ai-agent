import { readImportFile, type FileProblem, type ImportFile } from "@/modules/crm/import/parse";
import { ADDRESS_PARTS, checkRow, resolveMapping, type ImportField, type RowReason } from "@/modules/crm/import/rows";

// The import of customers in the browser (PILOT-F7): the file is read and checked here with the same functions as the
// worker of PILOT-B9, so the preview shows the rows as they will be saved. The server checks each row again.

type AddressPart = (typeof ADDRESS_PARTS)[number];

/** Where a column of the file goes: a field of the customer, or one part of the address. */
export type Target = Exclude<ImportField, "address"> | `address.${AddressPart}`;

/** The targets in the order of the choice. */
export const TARGETS: readonly Target[] = ["name", "kind", "phone", "email", ...ADDRESS_PARTS.map((part) => `address.${part}` as const), "language", "accessNote", "note"];

/** Rows of the preview. See "Behaviour" of PILOT-F7. */
export const PREVIEW_ROWS = 20;

/**
 * Column names that are matched by themselves, in English and Spanish, as `normalName` writes them. Names that
 * spreadsheets, phones and other programs of the trade use for their exports.
 */
const KNOWN: Record<Target, readonly string[]> = {
  name: ["name", "full name", "customer", "customer name", "client", "client name", "contact", "contact name", "display name", "nombre", "nombre completo", "cliente", "nombre del cliente", "contacto"],
  kind: ["kind", "type", "customer type", "client type", "tipo", "tipo de cliente"],
  phone: ["phone", "phone number", "mobile", "mobile phone", "cell", "cell phone", "telephone", "tel", "primary phone", "telefono", "numero de telefono", "celular", "movil", "tel movil"],
  email: ["email", "e mail", "email address", "mail", "primary email", "correo", "correo electronico", "email del cliente"],
  "address.line1": ["address", "street", "street address", "address 1", "address line 1", "street and number", "direccion", "calle", "domicilio", "direccion 1"],
  "address.line2": ["address 2", "address line 2", "apt", "apartment", "suite", "unit", "direccion 2", "apartamento", "depto", "departamento", "interior"],
  "address.city": ["city", "town", "ciudad", "municipio", "localidad"],
  "address.region": ["state", "region", "province", "state or region", "estado", "provincia", "region"],
  "address.postalCode": ["zip", "zip code", "zipcode", "postal code", "postcode", "codigo postal", "cp"],
  "address.country": ["country", "pais"],
  language: ["language", "preferred language", "idioma", "lengua"],
  accessNote: ["access note", "access notes", "access", "gate code", "entry", "nota de acceso", "acceso", "codigo de acceso"],
  note: ["note", "notes", "remarks", "comment", "comments", "nota", "notas", "comentario", "comentarios", "observaciones"],
};

/** A column name as it is compared: lower case, without accents, with words separated by single spaces. */
export function normalName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const BY_NAME = new Map<string, Target>(TARGETS.flatMap((target) => KNOWN[target].map((name) => [name, target] as const)));

/** The target of each column whose name is known, or null. Each target goes to the first column that has it. */
export function guessTargets(header: readonly string[]): (Target | null)[] {
  const taken = new Set<Target>();
  return header.map((name) => {
    const target = BY_NAME.get(normalName(name)) ?? null;
    if (!target || taken.has(target)) return null;
    taken.add(target);
    return target;
  });
}

/** The `mapping` of `customerImport`: for each chosen target, the name of its column; the address as an object. */
export function mappingOf(header: readonly string[], targets: readonly (Target | null)[]): Record<string, unknown> {
  const mapping: Record<string, unknown> = {};
  const address: Record<string, string> = {};
  targets.forEach((target, index) => {
    if (!target) return;
    if (target.startsWith("address.")) address[target.slice("address.".length)] = header[index];
    else mapping[target] = header[index];
  });
  if (Object.keys(address).length > 0) mapping.address = address;
  return mapping;
}

/** The text of a file of the computer, or why it cannot be imported. */
export function readFile(bytes: Uint8Array): { ok: true; file: ImportFile } | { ok: false; problem: FileProblem } {
  return readImportFile(bytes);
}

export type PreviewRow = { line: number; cells: string[] } & ({ ok: true; customer: Extract<ReturnType<typeof checkRow>, { ok: true }>["customer"] } | { ok: false; reason: RowReason });

/**
 * The first PREVIEW_ROWS rows as they will be saved, each with its customer or the reason it is refused, and how many
 * rows of the whole file are refused. Null when the mapping has no column for the name.
 */
export function previewOf(file: ImportFile, targets: readonly (Target | null)[], country: string): { rows: PreviewRow[]; refused: number } | null {
  const resolved = resolveMapping(file.header, mappingOf(file.header, targets));
  if (!resolved.ok) return null;
  let refused = 0;
  const rows: PreviewRow[] = [];
  for (const row of file.rows) {
    const result = checkRow(row.cells, resolved.columns, country);
    if (!result.ok) refused += 1;
    if (rows.length < PREVIEW_ROWS) rows.push({ line: row.line, cells: row.cells, ...result });
  }
  return { rows, refused };
}

/** The first value of a column that is not empty, as an example of what it holds. */
export function exampleOf(file: ImportFile, column: number): string {
  return file.rows.find((row) => (row.cells[column] ?? "").trim() !== "")?.cells[column]?.trim() ?? "";
}

/** The field of each column name, as the person chose them for the last import. */
export type SavedColumns = Record<string, Target>;

export function savedColumnsOf(header: readonly string[], targets: readonly (Target | null)[]): SavedColumns {
  return Object.fromEntries(header.flatMap((name, index) => (targets[index] ? [[name, targets[index]]] : [])));
}

/**
 * The guessed targets, with the choices of the last import for columns of the same name. So a corrected report, which
 * keeps the columns of the file, is read as the file was: as it is.
 */
export function withSaved(header: readonly string[], guessed: readonly (Target | null)[], saved: SavedColumns | null): (Target | null)[] {
  if (!saved) return [...guessed];
  const chosen = header.map((name) => (Object.hasOwn(saved, name) && (TARGETS as readonly string[]).includes(saved[name]) ? saved[name] : null));
  const taken = new Set(chosen.filter((target) => target !== null));
  return header.map((name, index) => chosen[index] ?? (guessed[index] && !taken.has(guessed[index]!) && !Object.hasOwn(saved, name) ? guessed[index] : null));
}
