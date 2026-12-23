/**
 * The split of the end-to-end tests over the runners of a CI job by their recorded time (e2e/shard-times.json), in
 * place of Playwright's split by count. Playwright gave each runner the same number of tests in file order, so the 76
 * parallel tests of demo-read-only.spec.ts all landed on e2e-mock (2): about 20 minutes of test time there against 9
 * to 11 on the other two, and e2e waited for it on every run (runs 51246320363, 51250217938).
 *
 * A file stays whole, as with Playwright, unless its tests run in parallel mode: then each test, or each serial group
 * inside it, can go to its own runner. The split depends only on the tests and the times, so every runner of a job
 * computes the same split and each test runs on exactly one of them.
 */

/** Seconds per test for a file with no recorded time and no other recorded file in its project. */
export const DEFAULT_TEST_SECONDS = 10;

/** A test as the split sees it: `group` is the unit that stays on one runner. */
export type ShardTest = { id: string; project: string; file: string; group: string };

/** Seconds per test of each spec file on its first try, by `project|file` (scripts/e2e-timings.ts --shard-times). */
export type ShardTimes = Record<string, number>;

export type Shard = { current: number; total: number };

/** `2/3` → runner 2 of 3; nothing → no split. */
export function parseShard(value: string | undefined): Shard | null {
  if (!value) return null;
  const match = /^(\d+)\/(\d+)$/.exec(value.trim());
  const current = Number(match?.[1]);
  const total = Number(match?.[2]);
  if (!match || total < 1 || current < 1 || current > total) throw new Error(`E2E_SHARD must be like 2/3, not "${value}"`);
  return { current, total };
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** The expected seconds of one test of a file: its recorded time, else the median of its project, else the default. */
export function testSeconds(times: ShardTimes, project: string, file: string): number {
  const known = times[`${project}|${file}`];
  if (known !== undefined) return known;
  const ofProject = Object.entries(times)
    .filter(([key]) => key.startsWith(`${project}|`))
    .map(([, seconds]) => seconds);
  return ofProject.length ? median(ofProject) : DEFAULT_TEST_SECONDS;
}

export type ShardPlan = { shardOf: Map<string, number>; seconds: number[] };

/**
 * Puts each group on a runner, the longest first, on the runner with the least time so far (the lowest number on a
 * tie). Groups of the same time go in the order of their keys, so the plan never depends on the order of the tests.
 */
export function planShards(tests: ShardTest[], times: ShardTimes, total: number): ShardPlan {
  const groups = new Map<string, number>();
  for (const test of tests) groups.set(test.group, (groups.get(test.group) ?? 0) + testSeconds(times, test.project, test.file));
  const ordered = [...groups].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const seconds = Array.from({ length: total }, () => 0);
  const shardOf = new Map<string, number>();
  for (const [group, time] of ordered) {
    const shard = seconds.indexOf(Math.min(...seconds));
    seconds[shard] += time;
    shardOf.set(group, shard + 1);
  }
  return { shardOf, seconds };
}

/** The ids of the tests of one runner, and the planned seconds of each runner. */
export function testsOfShard(tests: ShardTest[], times: ShardTimes, shard: Shard): { ids: Set<string>; seconds: number[] } {
  const plan = planShards(tests, times, shard.total);
  return { ids: new Set(tests.filter((test) => plan.shardOf.get(test.group) === shard.current).map((test) => test.id)), seconds: plan.seconds };
}
