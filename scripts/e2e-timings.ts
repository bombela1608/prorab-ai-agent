// The time of the end-to-end tests by spec file, from the report that the job e2e-timings of CI merges from the blobs
// of all e2e jobs (.github/workflows/ci.yml). It shows which files to split or speed up, and how even the shards are.
//
//   npx playwright merge-reports --reporter json all-blob-reports > e2e-report.json
//   node scripts/e2e-timings.ts e2e-report.json >> "$GITHUB_STEP_SUMMARY"
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Rows in the table of the slowest files. */
export const SLOWEST_FILES = 15;

interface Result {
  duration: number;
  status: string;
}
interface Suite {
  file?: string;
  specs?: { file: string; tests: { projectName: string; results: Result[] }[] }[];
  suites?: Suite[];
}

export type FileTime = { project: string; file: string; seconds: number; tests: number; retries: number };

/** The time of each spec file per project, with every attempt, as each attempt kept a runner busy. */
export function fileTimes(report: { suites: Suite[] }): FileTime[] {
  const times = new Map<string, FileTime>();
  const walk = (suite: Suite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        const key = `${test.projectName}|${spec.file}`;
        const row = times.get(key) ?? { project: test.projectName, file: spec.file, seconds: 0, tests: 0, retries: 0 };
        row.tests += 1;
        row.retries += Math.max(0, test.results.length - 1);
        row.seconds += test.results.reduce((sum, result) => sum + result.duration, 0) / 1000;
        times.set(key, row);
      }
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites) walk(suite);
  return [...times.values()].sort((a, b) => b.seconds - a.seconds);
}

const minutes = (seconds: number) => (seconds / 60).toFixed(1);

/** Markdown: the time of each project, and the slowest files. */
export function timingsMarkdown(rows: FileTime[]): string {
  const projects = new Map<string, number>();
  for (const row of rows) projects.set(row.project, (projects.get(row.project) ?? 0) + row.seconds);
  const lines = ["### End-to-end time by spec file", "", "| Project | Test time (min) |", "|---|---|"];
  for (const [project, seconds] of [...projects].sort((a, b) => b[1] - a[1])) lines.push(`| ${project} | ${minutes(seconds)} |`);
  lines.push("", `| File | Project | Tests | Retries | Test time (min) |`, "|---|---|---|---|---|");
  for (const row of rows.slice(0, SLOWEST_FILES)) lines.push(`| ${row.file} | ${row.project} | ${row.tests} | ${row.retries} | ${minutes(row.seconds)} |`);
  return `${lines.join("\n")}\n`;
}

// Real paths, not a URL with a path: import.meta.url writes a space as %20 and follows links (/var is /private/var on
// a Mac), and the script would do nothing there.
if (fileURLToPath(import.meta.url) === realpathSync(process.argv[1] ?? ".")) {
  const file = process.argv[2];
  if (!file) throw new Error("Give the JSON report: node scripts/e2e-timings.ts e2e-report.json");
  process.stdout.write(timingsMarkdown(fileTimes(JSON.parse(readFileSync(file, "utf8")) as { suites: Suite[] })));
}
