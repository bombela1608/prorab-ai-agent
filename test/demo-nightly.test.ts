import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// `npm run demo:nightly` (PILOT-B11) is the nightly job of the demo company in the release task: it deletes the old
// copies and then builds a new copy. The build runs also when the purge failed, and the job fails when either part
// failed, so the log of the task shows it. Here the script of package.json runs with `npm` replaced by a function
// that records each part and ends with the code the test gives it.

const script = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts["demo:nightly"];

function nightly(purge: number, build: number): { code: number; ran: string[] } {
  const fake = `npm() { echo "$2"; case "$2" in demo:purge) return ${purge};; demo:build) return ${build};; esac; return 99; }`;
  try {
    return { code: 0, ran: execFileSync("sh", ["-c", `${fake}\n${script}`], { encoding: "utf8" }).trim().split("\n") };
  } catch (error) {
    const failed = error as { status: number; stdout: string };
    return { code: failed.status, ran: failed.stdout.trim().split("\n") };
  }
}

describe("npm run demo:nightly", () => {
  it("deletes the old copies first and then builds the new copy", () => {
    expect(nightly(0, 0)).toEqual({ code: 0, ran: ["demo:purge", "demo:build"] });
  });

  it("still builds when the purge failed, and then fails", () => {
    expect(nightly(1, 0)).toEqual({ code: 1, ran: ["demo:purge", "demo:build"] });
  });

  it("fails when the build failed", () => {
    expect(nightly(0, 1)).toEqual({ code: 1, ran: ["demo:purge", "demo:build"] });
  });
});
