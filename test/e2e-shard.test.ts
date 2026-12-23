import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_TEST_SECONDS, parseShard, planShards, type ShardTest, testSeconds, testsOfShard } from "../e2e/shard";
import { shardTimes } from "../scripts/e2e-timings";

const file = (project: string, name: string, count: number, parallel = false): ShardTest[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `${name}-${index}`,
    project,
    file: name,
    group: parallel ? `${project}|${name}|${index}` : `${project}|${name}`,
  }));

describe("E2E_SHARD", () => {
  it("reads runner 2 of 3, and nothing as no split", () => {
    expect(parseShard("2/3")).toEqual({ current: 2, total: 3 });
    expect(parseShard(undefined)).toBeNull();
  });

  it("refuses a runner outside the job", () => {
    for (const value of ["0/3", "4/3", "2", "a/b"]) expect(() => parseShard(value)).toThrow("E2E_SHARD");
  });
});

describe("the expected time of a test", () => {
  const times = { "chromium|a.spec.ts": 2, "chromium|b.spec.ts": 4, "chromium|c.spec.ts": 30 };

  it("is the recorded time of its file", () => expect(testSeconds(times, "chromium", "b.spec.ts")).toBe(4));

  it("is the median of its project for a file with no recorded time", () => expect(testSeconds(times, "chromium", "new.spec.ts")).toBe(4));

  it("is the default when its project has no recorded file", () => expect(testSeconds(times, "integration", "x.spec.ts")).toBe(DEFAULT_TEST_SECONDS));
});

describe("the split by time", () => {
  // As on CI before: 76 parallel tests of one file in a row, which Playwright's split by count gave to one runner.
  const tests = [...file("chromium", "a.spec.ts", 140, false), ...file("chromium", "demo-read-only.spec.ts", 76, true), ...file("chromium", "z.spec.ts", 130, false)];
  const times = { "chromium|a.spec.ts": 4, "chromium|demo-read-only.spec.ts": 11.4, "chromium|z.spec.ts": 5 };

  it("spreads the tests of a parallel file over the runners", () => {
    const runners = [1, 2, 3].map((current) => testsOfShard(tests, times, { current, total: 3 }).ids);
    for (const ids of runners) expect([...ids].some((id) => id.startsWith("demo-read-only"))).toBe(true);
  });

  it("keeps a file that is not parallel whole on one runner", () => {
    const plan = planShards(tests, times, 3);
    expect(plan.shardOf.get("chromium|a.spec.ts")).toBeDefined();
    const runners = [1, 2, 3].map((current) => testsOfShard(tests, times, { current, total: 3 }).ids);
    expect(runners.filter((ids) => ids.has("a.spec.ts-0")).length).toBe(1);
    for (const ids of runners) expect(ids.has("a.spec.ts-0")).toBe(ids.has("a.spec.ts-139"));
  });

  it("runs each test on exactly one runner", () => {
    const runners = [1, 2, 3].map((current) => [...testsOfShard(tests, times, { current, total: 3 }).ids]);
    expect(runners.flat().sort()).toEqual(tests.map((test) => test.id).sort());
  });

  it("plans the runners within a minute of each other", () => {
    const { seconds } = planShards(tests, times, 3);
    expect(Math.max(...seconds) - Math.min(...seconds)).toBeLessThan(60);
  });

  it("gives the same split whatever the order of the tests", () => {
    const reversed = [...tests].reverse();
    for (const current of [1, 2, 3]) {
      expect([...testsOfShard(reversed, times, { current, total: 3 }).ids].sort()).toEqual([...testsOfShard(tests, times, { current, total: 3 }).ids].sort());
    }
  });
});

describe("the recorded times", () => {
  it("count the first try of each test only", () => {
    const report = {
      suites: [
        {
          specs: [
            { file: "a.spec.ts", tests: [{ projectName: "chromium", results: [{ duration: 30_000, status: "failed" }, { duration: 2_000, status: "passed" }] }] },
            { file: "a.spec.ts", tests: [{ projectName: "chromium", results: [{ duration: 10_000, status: "passed" }] }] },
          ],
        },
      ],
    };
    expect(shardTimes(report)).toEqual({ "chromium|a.spec.ts": 20 });
  });

  it("cover every spec file that the sharded projects run", () => {
    const times = JSON.parse(readFileSync("e2e/shard-times.json", "utf8")) as Record<string, number>;
    expect(times["chromium|demo-read-only.spec.ts"]).toBeGreaterThan(0);
    expect(times["integration|demo.spec.ts"]).toBeGreaterThan(0);
  });
});

// The nightly switch of the demo builds a whole copy, about 2.5 minutes: in a file of its own, the split can run it on
// another runner than the rest of the demo, and e2e-integration no longer waits for both on one runner.
describe("the integration runners with the recorded times", () => {
  it("run the nightly switch of the demo on another runner than the rest of the demo", () => {
    const times = JSON.parse(readFileSync("e2e/shard-times.json", "utf8")) as Record<string, number>;
    const tests: ShardTest[] = Object.keys(times)
      .filter((key) => key.startsWith("integration|"))
      .map((key) => ({ id: key, project: "integration", file: key.slice("integration|".length), group: key }));
    const plan = planShards(tests, times, 2);
    expect(plan.shardOf.get("integration|demo-nightly.spec.ts")).toBeDefined();
    expect(plan.shardOf.get("integration|demo-nightly.spec.ts")).not.toBe(plan.shardOf.get("integration|demo.spec.ts"));
  });
});
