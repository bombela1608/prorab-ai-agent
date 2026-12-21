import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { checkRow } from "./rows";

// Reads an import file in its own process: docs/multi-tenancy.md#isolation and PILOT-B9. The worker passes the file and
// writes the customers that come back.

/** A file of 5 MB takes a few seconds; one that takes longer is refused as a whole. */
export const IMPORT_READ_TIMEOUT_MS = 120_000;

/** Memory of the reading process, in MB: 10,000 rows with their cells twice, as text and as JSON. */
export const IMPORT_READ_MEMORY_MB = 512;

/**
 * Most output of the reading process, in bytes. 10,000 rows of a 5 MB file come back as JSON with their cells and
 * results in about 20 MB; a process that writes more is stopped and the file is refused.
 */
export const IMPORT_READ_OUTPUT_BYTES = 64 * 1024 * 1024;

// Next to this file, wherever the worker starts; no bundler sees the worker.
const READER = fileURLToPath(new URL("./reader-process.ts", import.meta.url));

/** The settings of the reading process: only what Node.js and tsx need. Database addresses and keys stay in the worker. */
const READER_ENV_NAMES = ["PATH", "HOME", "TMPDIR", "NODE_ENV"] as const;

export type CheckedRow = { line: number; cells: string[]; result: ReturnType<typeof checkRow> };

export type ReadImport = { problem: "file_refused" | "too_many" } | { header: string[]; phoneColumn: number | null; rows: CheckedRow[] };

/** The settings the reading process gets: only READER_ENV_NAMES of the worker's, so no address of a database and no key. */
export function readerEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(READER_ENV_NAMES.flatMap((name) => (env[name] ? [[name, env[name]]] : []))) as NodeJS.ProcessEnv;
}

/**
 * Reads a CSV file of a customer import in a separate process without secrets, and checks each row with the mapping
 * and the company's country. A process that fails, runs out of memory or takes longer than IMPORT_READ_TIMEOUT_MS
 * refuses the file. Cost: one process of Node.js for the time of reading.
 */
export async function readImport(content: Uint8Array, mapping: unknown, country: string): Promise<ReadImport> {
  const child = spawn(process.execPath, [`--max-old-space-size=${IMPORT_READ_MEMORY_MB}`, "--import", "tsx", READER, JSON.stringify({ mapping, country })], {
    env: readerEnv(),
    stdio: ["pipe", "pipe", "ignore"],
  });
  const parts: Buffer[] = [];
  let size = 0;
  child.stdout.on("data", (part: Buffer) => {
    size += part.length;
    if (size > IMPORT_READ_OUTPUT_BYTES) child.kill("SIGKILL");
    else parts.push(part);
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), IMPORT_READ_TIMEOUT_MS);
  const exit = new Promise<number | null>((resolve) => {
    child.on("error", () => resolve(null));
    child.on("close", (code: number | null) => resolve(code));
  });
  // A process that stops early closes stdin; the error of the write is then the same as its exit.
  child.stdin.on("error", () => {});
  child.stdin.end(Buffer.from(content));
  const code = await exit;
  clearTimeout(timer);
  if (code !== 0) return { problem: "file_refused" };
  const last = Buffer.concat(parts).toString().trim().split("\n").at(-1) ?? "";
  try {
    const answer = JSON.parse(last) as ReadImport;
    return "problem" in answer || "rows" in answer ? answer : { problem: "file_refused" };
  } catch {
    return { problem: "file_refused" };
  }
}
