import { describe, expect, it } from "vitest";
import { fileTimes, timingsMarkdown } from "../scripts/e2e-timings";

// The summary of CI that shows which end-to-end spec files take the time.

const test = (projectName: string, ...durations: number[]) => ({ projectName, results: durations.map((duration) => ({ duration, status: "passed" })) });
const report = {
  suites: [
    { file: "roles.spec.ts", specs: [{ file: "roles.spec.ts", tests: [test("integration", 60_000), test("integration", 30_000, 30_000)] }] },
    { file: "calendar.spec.ts", suites: [{ specs: [{ file: "calendar.spec.ts", tests: [test("chromium", 12_000), test("speed", 6_000)] }] }] },
  ],
};

describe("the time of the end-to-end tests", () => {
  it("adds every attempt of every test per file and project, the slowest first", () => {
    expect(fileTimes(report)).toEqual([
      { project: "integration", file: "roles.spec.ts", seconds: 120, tests: 2, retries: 1 },
      { project: "chromium", file: "calendar.spec.ts", seconds: 12, tests: 1, retries: 0 },
      { project: "speed", file: "calendar.spec.ts", seconds: 6, tests: 1, retries: 0 },
    ]);
  });

  it("writes the time of each project and the slowest files as Markdown", () => {
    const markdown = timingsMarkdown(fileTimes(report));
    expect(markdown).toContain("| integration | 2.0 |");
    expect(markdown).toContain("| roles.spec.ts | integration | 2 | 1 | 2.0 |");
  });
});
