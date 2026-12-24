// Decides whether CI of a pull request runs the end-to-end tests (.github/workflows/ci.yml). They take most of the time of
// CI, and a change of documents alone cannot change them, unless code reads that document: the table of permissions,
// the state machines and others are read at run time. Runs with Node alone, before `npm ci`.
//
//   git diff --name-only HEAD^1 HEAD | node scripts/ci-changes.ts
//
// Writes `e2e=true|false` to GITHUB_OUTPUT and says why. The checks and the unit tests always run.
import { appendFileSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Files that no code imports, unless a source names them: text and pictures of the documents. */
const DOCUMENT = /\.md$|^docs\/.*\.(svg|png|jpg)$/i;
/**
 * Folders whose files can change what the end-to-end tests see. Unit tests (`*.test.ts`, test/) cannot, and the checks
 * and unit tests run anyway, so a document that only they read does not run the end-to-end tests.
 */
const SOURCE_DIRS = ["src", "e2e", "scripts", "prisma", "widget", "docker", "public"];
/** Unit tests, which do not change the end-to-end tests, and this file, whose tests name documents as examples. */
const NOT_SOURCE = /\.test\.[cm]?tsx?$|ci-changes\.ts$/;
/** Files at the top that can read a document, such as playwright.config.ts or package.json. */
const SOURCE_FILE = /\.(ts|tsx|mts|cts|js|mjs|cjs|css|json|ya?ml|sh)$|^Dockerfile$/;
/** Folders that hold no source of ours. */
const SKIPPED = new Set(["node_modules", ".next", "generated", "test-results", "playwright-report", "blob-report"]);

/**
 * The folders and the file that a source could name to read `file`: docs/api/permissions.md gives docs/api and
 * docs/api/permissions.md. The top folder alone, such as docs, is not counted, as "docs" is also a reserved address.
 */
export function namesOf(file: string): string[] {
  const parts = file.split("/");
  return parts.slice(1).map((_, index) => parts.slice(0, index + 2).join("/"));
}

/**
 * Whether a source names `name` as code does to read it: in quotes, alone or as the start of a longer path. A comment
 * that names a document to explain something does not read it.
 */
export function readsPath(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`["']${escaped}(["'/])`).test(text);
}

/**
 * Whether the end-to-end tests must run for these changed files: true unless every file is a document that no source
 * reads. `sources` holds the text of every source file. An empty list runs them, as it means the diff was not read.
 */
export function needsEndToEnd(changed: string[], sources: string[]): { run: boolean; reason: string } {
  const files = changed.map((file) => file.trim()).filter(Boolean);
  if (!files.length) return { run: true, reason: "no changed files were found, so everything runs" };
  const code = files.find((file) => !DOCUMENT.test(file));
  if (code) return { run: true, reason: `${code} is not a document` };
  for (const file of files) {
    const name = namesOf(file).find((candidate) => sources.some((text) => readsPath(text, candidate)));
    if (name) return { run: true, reason: `code reads ${file} (it names ${name})` };
  }
  return { run: false, reason: `only documents changed (${files.length} files), and no code reads them` };
}

/** The text of every source file under the folders of SOURCE_DIRS and at the top of the repository. */
function readSources(root = "."): string[] {
  const texts: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIPPED.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (SOURCE_FILE.test(entry.name) && !NOT_SOURCE.test(entry.name) && statSync(path).size < 2_000_000) texts.push(readFileSync(path, "utf8"));
    }
  };
  for (const dir of SOURCE_DIRS) {
    try {
      walk(join(root, dir));
    } catch {
      // A folder that does not exist names nothing.
    }
  }
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && SOURCE_FILE.test(entry.name)) texts.push(readFileSync(join(root, entry.name), "utf8"));
  }
  return texts;
}

// Real paths, not a URL with a path: import.meta.url writes a space as %20 and follows links (/var is /private/var on
// a Mac), and the script would do nothing there.
if (fileURLToPath(import.meta.url) === realpathSync(process.argv[1] ?? ".")) {
  const changed = readFileSync(0, "utf8").split("\n");
  const { run, reason } = needsEndToEnd(changed, readSources());
  console.log(`End-to-end tests ${run ? "run" : "are skipped"}: ${reason}.`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `e2e=${run}\n`);
}
