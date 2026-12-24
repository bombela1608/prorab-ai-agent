import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// A script started directly runs its main part; imported by a test, it does not. The old check compared
// import.meta.url with `file://${process.argv[1]}`: in a folder with a space the URL has %20, so a script started there
// did nothing and ended with code 0 (review of #673). A folder behind a link, such as /var on a Mac, had the same fault.

const OLD_CHECK = "import.meta.url === `file://${process.argv[1]}`";
const NEW_CHECK = 'fileURLToPath(import.meta.url) === realpathSync(process.argv[1] ?? ".")';

describe("scripts started directly", () => {
  it("never compare import.meta.url with file:// and the argument", () => {
    const scripts = readdirSync("scripts").filter((name) => name.endsWith(".ts"));
    const old = scripts.filter((name) => readFileSync(join("scripts", name), "utf8").includes(OLD_CHECK));
    expect(old).toEqual([]);
    for (const name of ["ci-changes.ts", "e2e-timings.ts", "release-check.ts", "release-queue.ts"]) {
      expect(readFileSync(join("scripts", name), "utf8")).toContain(NEW_CHECK);
    }
  });

  it("run their main part from a folder with a space", () => {
    const folder = mkdtempSync(join(tmpdir(), "prorab with space "));
    try {
      copyFileSync("scripts/e2e-timings.ts", join(folder, "e2e-timings.ts"));
      const report = { suites: [{ specs: [{ file: "a.spec.ts", tests: [{ projectName: "chromium", results: [{ duration: 60_000, status: "passed" }] }] }] }] };
      writeFileSync(join(folder, "report.json"), JSON.stringify(report));
      const printed = execFileSync("node", [join(folder, "e2e-timings.ts"), join(folder, "report.json")], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      expect(printed).toContain("| a.spec.ts | chromium | 1 | 0 | 1.0 |");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
