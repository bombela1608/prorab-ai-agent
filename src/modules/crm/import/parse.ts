// Reading the CSV file of a customer import (PILOT-B9): its text, its separator and its rows. Pure functions: the
// import job reads the file in the process without database credentials and passes its bytes here.

/** Largest file: 5 MB. See "Decided" of PILOT-B9. */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
/** Most rows, without the header. See "Decided" of PILOT-B9. */
export const IMPORT_MAX_ROWS = 10_000;

/** The separators a file may use. The first wins a tie: most files that spreadsheets write use commas. */
const SEPARATORS = [",", ";", "\t", "|"] as const;
export type Separator = (typeof SEPARATORS)[number];

/** The byte order mark that some programs write at the start of a UTF-8 file. */
const BOM = "\uFEFF";
const QUOTE = '"';

/**
 * The text of the file: UTF-8, or Windows-1252 when the bytes are not valid UTF-8, as older spreadsheets save them.
 * A leading byte order mark is dropped.
 */
export function decodeImport(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  return text.startsWith(BOM) ? text.slice(BOM.length) : text;
}

/** The separator of the file: the one that appears most often in its first line, outside quotes. */
export function findSeparator(text: string): Separator {
  const counts = new Map<string, number>(SEPARATORS.map((separator) => [separator, 0]));
  let quoted = false;
  for (const char of text) {
    if (char === QUOTE) quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) break;
    else if (!quoted && counts.has(char)) counts.set(char, counts.get(char)! + 1);
  }
  let best: Separator = SEPARATORS[0];
  for (const separator of SEPARATORS) if (counts.get(separator)! > counts.get(best)!) best = separator;
  return best;
}

/**
 * The rows of CSV text, each with its cells, as RFC 4180 writes them: a quoted cell may hold separators, line breaks
 * and doubled quotes. Lines end with LF or CRLF. A row whose cells are all empty is left out; `line` is the number of
 * the line where the row starts, counted from 1, so the report can name it.
 */
export function parseCsv(text: string, separator: Separator): { line: number; cells: string[] }[] {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((value) => value.trim() !== "")) rows.push({ line: rowLine, cells });
    cells = [];
    cell = "";
  };
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === QUOTE && text[index + 1] === QUOTE) {
        cell += QUOTE;
        index++;
      } else if (char === QUOTE) quoted = false;
      else {
        if (char === "\n") line++;
        cell += char;
      }
    } else if (char === QUOTE && cell === "") quoted = true;
    else if (char === separator) {
      cells.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      endRow();
      line++;
      rowLine = line;
    } else cell += char;
  }
  if (cell !== "" || cells.length > 0) endRow();
  return rows;
}

/** Why a file cannot be imported at all, with the code of the API (docs/api/README.md). */
export type FileProblem = { code: "GUARD_FAILED"; reason: "file_refused" } | { code: "GUARD_FAILED"; reason: "too_many"; details: { limit: number } };

export type ImportFile = { header: string[]; rows: { line: number; cells: string[] }[] };

/**
 * The header and the rows of an import file, or why it is refused: larger than IMPORT_MAX_BYTES or without a header
 * (`file_refused`), or with more than IMPORT_MAX_ROWS rows (`too_many`).
 */
export function readImportFile(bytes: Uint8Array): { ok: true; file: ImportFile } | { ok: false; problem: FileProblem } {
  if (bytes.byteLength > IMPORT_MAX_BYTES) return { ok: false, problem: { code: "GUARD_FAILED", reason: "file_refused" } };
  const text = decodeImport(bytes);
  const [header, ...rows] = parseCsv(text, findSeparator(text));
  if (!header) return { ok: false, problem: { code: "GUARD_FAILED", reason: "file_refused" } };
  if (rows.length > IMPORT_MAX_ROWS) return { ok: false, problem: { code: "GUARD_FAILED", reason: "too_many", details: { limit: IMPORT_MAX_ROWS } } };
  return { ok: true, file: { header: header.cells.map((name) => name.trim()), rows } };
}
