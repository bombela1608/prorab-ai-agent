import { describe, expect, it } from "vitest";
import { IDLE_FRAME_MS, IDLE_LOOKS, IDLE_PAUSE_MS, percentile95, RunnerTooSlowError, waitForSmoothRunner } from "../e2e/speed";

// A speed test measures its budgets only on a runner that draws an idle page smoothly (run 51162946442), and never
// passes without a measurement.

const smooth = Array.from({ length: 60 }, () => 16.7);
const slow = Array.from({ length: 20 }, () => 50);

function looks(answers: number[][]) {
  const lines: string[] = [];
  const pauses: number[] = [];
  let index = 0;
  const run = () =>
    waitForSmoothRunner(
      () => Promise.resolve(answers[Math.min(index++, answers.length - 1)]),
      (ms) => {
        pauses.push(ms);
        return Promise.resolve();
      },
      (line) => lines.push(line),
    );
  return { run, lines, pauses, looked: () => index };
}

describe("the idle page before a speed test", () => {
  it("lets the test measure at once on a smooth runner, and logs the idle numbers", async () => {
    const check = looks([smooth]);
    expect(await check.run()).toBe(17);
    expect(check.looked()).toBe(1);
    expect(check.lines).toEqual([`Idle page, look 1 of ${IDLE_LOOKS}: 95 % of frames within 17 ms (smooth: ${IDLE_FRAME_MS} ms or less).`]);
  });

  it("waits out a short burst of other work on the runner", async () => {
    const check = looks([slow, smooth]);
    expect(await check.run()).toBe(17);
    expect(check.pauses).toEqual([IDLE_PAUSE_MS]);
  });

  it("fails as inconclusive when the runner is slow on every look, never passes without a measurement", async () => {
    const check = looks([slow]);
    await expect(check.run()).rejects.toThrow(RunnerTooSlowError);
    await expect(looks([slow]).run()).rejects.toThrow(/Inconclusive: .*50, 50, 50 ms on 3 looks/);
    expect(check.looked()).toBe(IDLE_LOOKS);
  });

  it("takes the 95th percentile, so one late frame of an idle page does not count", () => {
    expect(percentile95([...smooth, 120])).toBe(17);
    expect(percentile95([])).toBe(Number.POSITIVE_INFINITY);
  });
});
