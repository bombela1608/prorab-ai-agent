import { spawn } from "node:child_process";
import { join } from "node:path";
import type { Block } from "./parse";
import type { KnowledgeError } from "./rules";

// Reads an uploaded document in its own process: docs/multi-tenancy.md#isolation and PILOT-B2. The worker passes the
// file and stores the returned text.

/** A document that takes longer to read is treated as damaged: a normal file of 25 MB takes some seconds. */
export const READ_TIMEOUT_MS = 120_000;

/** Memory of the reading process, in MB. A file made to fill the memory stops this process, not the worker. */
export const READ_MEMORY_MB = 1_024;

// From the root of the project, as the worker starts there; no bundler sees this file.
const READER = join(process.cwd(), "src/modules/knowledge/reader-process.ts");

/**
 * The settings that the reading process gets: only what Node.js and tsx need to start. Database addresses, keys of the
 * file store and the credentials of the container role stay in the worker.
 */
const READER_ENV_NAMES = ["PATH", "HOME", "TMPDIR", "NODE_ENV"] as const;

export type ReadResult = { blocks: Block[] } | { error: Extract<KnowledgeError, "no_text" | "password" | "damaged"> };

/**
 * Reads the text of a PDF, Word, text or Markdown file in a separate process without secrets. Returns its blocks, or
 * the code of why it cannot be read. A process that fails, runs out of memory or takes longer than READ_TIMEOUT_MS
 * counts as a damaged file. Cost: one process of Node.js for the time of reading.
 */
export async function readDocument(content: Uint8Array, mimeType: string): Promise<ReadResult> {
  const env = Object.fromEntries(READER_ENV_NAMES.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))) as NodeJS.ProcessEnv;
  const child = spawn(process.execPath, [`--max-old-space-size=${READ_MEMORY_MB}`, "--import", "tsx", READER, mimeType], { env, stdio: ["pipe", "pipe", "ignore"] });
  let output = "";
  child.stdout.on("data", (part: Buffer) => (output += part.toString()));
  const timer = setTimeout(() => child.kill("SIGKILL"), READ_TIMEOUT_MS);
  const exit = new Promise<number | null>((resolve) => {
    child.on("error", () => resolve(null));
    child.on("close", (code: number | null) => resolve(code));
  });
  // A process that stops early closes stdin; the error of the write is then the same as its exit.
  child.stdin.on("error", () => {});
  child.stdin.end(Buffer.from(content));
  const code = await exit;
  clearTimeout(timer);
  if (code !== 0) return { error: "damaged" };
  // A parser may write warnings first; the answer is the last line.
  const last = output.trim().split("\n").at(-1) ?? "";
  try {
    const answer = JSON.parse(last) as ReadResult;
    return "blocks" in answer || "error" in answer ? answer : { error: "damaged" };
  } catch {
    return { error: "damaged" };
  }
}
