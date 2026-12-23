import { readFileSync } from "node:fs";
import path from "node:path";
import type { FullConfig, Reporter, Suite, TestCase, TestRun } from "@playwright/test/reporter";
import { parseShard, type ShardTest, type ShardTimes, testsOfShard } from "./shard";

/** Recorded times of the spec files (scripts/e2e-timings.ts --shard-times), from the folder of playwright.config.ts. */
const TIMES_FILE = "e2e/shard-times.json";

/** The unit that stays on one runner: the file, or in parallel mode the test or its outermost serial group. */
function groupOf(test: TestCase, testRun: TestRun, key: string): string {
  if (testRun.mode(test.parent) !== "parallel") return key;
  let serial: Suite | undefined;
  for (let suite: Suite | undefined = test.parent; suite && suite.type === "describe"; suite = suite.parent) {
    if (testRun.mode(suite) === "serial") serial = suite;
  }
  return serial ? `${key}|${serial.titlePath().join(" › ")}` : `${key}|${test.titlePath().join(" › ")}`;
}

/**
 * Runs only this runner's part of the tests when E2E_SHARD is set (`2/3`), split by recorded time (e2e/shard.ts).
 * playwright.config.ts adds it only then; without it Playwright's own --shard still works.
 */
export default class ShardReporter implements Reporter {
  printsToStdio() {
    return false;
  }

  async preprocess({ config, suite, testRun }: { config: FullConfig; suite: Suite; testRun: TestRun }) {
    const shard = parseShard(process.env.E2E_SHARD);
    if (!shard) return;
    testRun.skipSharding();
    const root = config.configFile ? path.dirname(config.configFile) : process.cwd();
    const times = JSON.parse(readFileSync(path.join(root, TIMES_FILE), "utf8")) as ShardTimes;
    const cases = suite.allTests();
    const tests: ShardTest[] = cases.map((test) => {
      const project = test.parent.project();
      const file = path.relative(project?.testDir ?? "", test.location.file).split(path.sep).join("/");
      const key = `${project?.name ?? ""}|${file}`;
      return { id: test.id, project: project?.name ?? "", file, group: groupOf(test, testRun, key) };
    });
    const { ids, seconds } = testsOfShard(tests, times, shard);
    for (const test of cases) if (!ids.has(test.id)) testRun.exclude(test);
    const planned = seconds.map((value, index) => `${index + 1}: ${(value / 60).toFixed(1)}`).join(", ");
    process.stderr.write(`E2E_SHARD ${shard.current}/${shard.total}: ${ids.size} of ${cases.length} tests; planned test minutes per runner ${planned}\n`);
  }
}
