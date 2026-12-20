import { t } from "@/ui/messages";
import { IMPORT_MAX_ROWS } from "./parse";
import type { RowReason } from "./rows";

// The report of a customer import (PILOT-B9): a CSV file with each refused and each known row, its line in the file and
// the reason, then the columns of the uploaded file. Pure: the import job writes the bytes to the file store.

/** Why a row is in the report: refused with a code of PILOT-B9, or known; or, on line 0, why the file was refused. */
export type ReportReason = RowReason | "known" | "file_refused" | "too_many";

/** Spreadsheets run a cell that starts with one of these as a formula. See "Decided" of PILOT-B9. */
const FORMULA_START = /^[=+\-@]/;
/** Excel reads a CSV file as UTF-8 only with a byte order mark. */
const BOM = "\uFEFF";

/** One cell as CSV writes it: quoted when it holds a comma, a quote or a line break. */
function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * The bytes of the report: UTF-8 with a byte order mark, comma separated, rows in the order of the file. A cell that
 * starts with =, +, - or @ gets an apostrophe in front, except in the phone column (`phoneColumn`), where +1 … is a
 * number and not a formula.
 */
export function importReport(header: readonly string[], rows: readonly { line: number; reason: ReportReason; cells: readonly string[] }[], phoneColumn?: number): Uint8Array {
  const safe = (value: string, column: number | null) => (column !== phoneColumn && FORMULA_START.test(value) ? `'${value}` : value);
  const lines = [[t("import.report.line"), t("import.report.reason"), ...header.map((name, index) => safe(name, index))]];
  for (const row of [...rows].sort((a, b) => a.line - b.line)) {
    lines.push([row.line > 0 ? String(row.line) : "", t(`import.reasons.${row.reason}`, { limit: IMPORT_MAX_ROWS.toLocaleString("en-US") }), ...header.map((_, index) => safe(row.cells[index] ?? "", index))]);
  }
  return new TextEncoder().encode(BOM + lines.map((cells) => cells.map(csvCell).join(",")).join("\r\n") + "\r\n");
}
