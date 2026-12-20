// The process that reads one import file (PILOT-B9). readImport starts it without database credentials or other
// secrets, as docs/multi-tenancy.md#isolation asks: whatever the file holds, this process reaches no data.
// Input: `{ "mapping": …, "country": "US" }` as the first argument, the content of the file on stdin. Output: one line
// of JSON on stdout, the ReadImport of ./reading.
import { readImportFile } from "./parse";
import { checkRow, resolveMapping } from "./rows";

async function main() {
  const parts: Buffer[] = [];
  for await (const part of process.stdin) parts.push(part as Buffer);
  const { mapping, country } = JSON.parse(process.argv[2] ?? "{}") as { mapping: unknown; country: string };
  const read = readImportFile(new Uint8Array(Buffer.concat(parts)));
  if (!read.ok) {
    process.stdout.write(`${JSON.stringify({ problem: read.problem.reason })}\n`);
    return;
  }
  const { header, rows } = read.file;
  const resolved = resolveMapping(header, mapping, "empty");
  // The command checked the mapping without the file; a mapping that is still wrong refuses the file as a whole.
  if (!resolved.ok) {
    process.stdout.write(`${JSON.stringify({ problem: "file_refused" })}\n`);
    return;
  }
  const checked = rows.map((row) => ({ line: row.line, cells: row.cells, result: checkRow(row.cells, resolved.columns, country) }));
  process.stdout.write(`${JSON.stringify({ header, phoneColumn: resolved.columns.phone ?? null, rows: checked })}\n`);
}

void main();
