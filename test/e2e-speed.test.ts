import { describe, expect, it } from "vitest";
import {
  IDLE_FRAME_MS,
  IDLE_LOOKS,
  IDLE_PAUSE_MS,
  MEASURE_TRIES,
  measureWithinBudgets,
  type Numbers,
  OverBudgetError,
  percentile95,
  RunnerTooSlowError,
  waitForSmoothRunner,
} from "../e2e/speed";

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

// One measurement is noisy even on a smooth runner: main run 51211008748 dragged with frames of 50 ms against 34, and
// a second measurement in the same job mostly keeps the budget. A real regression is slow on every try.
describe("the tries of a speed test", () => {
  const budgets = { "longest task": 200, frames: 34 };

  function tries(answers: (Numbers | Error)[]) {
    const lines: string[] = [];
    let index = 0;
    const run = () =>
      measureWithinBudgets(
        "Busy day",
        () => {
          const answer = answers[Math.min(index++, answers.length - 1)];
          return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
        },
        budgets,
        (line) => lines.push(line),
      );
    return { run, lines, tried: () => index };
  }

  it("passes on the first try within every budget, and logs it", async () => {
    const check = tries([{ "longest task": 90, frames: 17 }]);
    expect(await check.run()).toEqual({ "longest task": 90, frames: 17 });
    expect(check.tried()).toBe(1);
    expect(check.lines).toEqual([`Busy day, try 1 of ${MEASURE_TRIES}: longest task 90 ms (budget: under 200 ms), frames 17 ms (budget: under 34 ms).`]);
  });

  it("measures again after a noisy try, as on main run 51211008748", async () => {
    const check = tries([
      { "longest task": 190, frames: 50 },
      { "longest task": 125, frames: 17 },
    ]);
    expect(await check.run()).toEqual({ "longest task": 125, frames: 17 });
    expect(check.tried()).toBe(2);
    expect(check.lines[0]).toMatch(/try 1 of 3: .*frames 50 ms .*: over budget\.$/);
  });

  it("needs one try within all budgets at once, not each budget on another try", async () => {
    const check = tries([
      { "longest task": 250, frames: 17 },
      { "longest task": 90, frames: 50 },
    ]);
    await expect(check.run()).rejects.toThrow(OverBudgetError);
    expect(check.tried()).toBe(MEASURE_TRIES);
  });

  it("fails a real regression, slow on every try, with every try in the message", async () => {
    const check = tries([{ "longest task": 90, frames: 67 }]);
    await expect(check.run()).rejects.toThrow(
      /Busy day was over budget on all 3 tries: try 1: .*frames 67 ms.*; try 2: .*; try 3: .*frames 67 ms \(budget: under 34 ms\)\./,
    );
    expect(check.tried()).toBe(MEASURE_TRIES);
    expect(MEASURE_TRIES).toBe(3);
  });

  it("does not count a budget exactly at its limit as within", async () => {
    await expect(tries([{ "longest task": 200, frames: 17 }]).run()).rejects.toThrow(OverBudgetError);
  });

  it("stops at once when the runner is too slow to measure: that is not a try", async () => {
    const check = tries([new RunnerTooSlowError("Inconclusive")]);
    await expect(check.run()).rejects.toThrow(RunnerTooSlowError);
    expect(check.tried()).toBe(1);
  });
});

// Review of #706: a try with too few frames is no measurement, and an inconclusive runner names the tries before it.
describe("the tries of a speed test, follow-up", () => {
  const budgets = { frames: 34 };
  const answers = (list: (Numbers | Error)[]) => {
    let index = 0;
    return {
      measure: () => {
        const answer = list[Math.min(index++, list.length - 1)];
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      },
      tried: () => index,
    };
  };

  it("never counts a try with fewer frames than the minimum as within, and logs the count", async () => {
    const lines: string[] = [];
    const { measure, tried } = answers([
      { frames: 17, "frames while dragging": 5 },
      { frames: 17, "frames while dragging": 40 },
    ]);
    expect(await measureWithinBudgets("Busy day", measure, budgets, (line) => lines.push(line), { "frames while dragging": 20 })).toEqual({ frames: 17, "frames while dragging": 40 });
    expect(tried()).toBe(2);
    expect(lines[0]).toBe("Busy day, try 1 of 3: frames 17 ms (budget: under 34 ms), frames while dragging 5 (at least 20): too few to measure.");
    expect(lines[1]).toBe("Busy day, try 2 of 3: frames 17 ms (budget: under 34 ms), frames while dragging 40 (at least 20).");
  });

  it("fails when every try is too short, so a measurement that silently got shorter is seen", async () => {
    const { measure } = answers([{ frames: 17, "frames while dragging": 3 }]);
    await expect(measureWithinBudgets("Busy day", measure, budgets, () => {}, { "frames while dragging": 20 })).rejects.toThrow(OverBudgetError);
    const missing = answers([{ frames: 17 }]);
    await expect(measureWithinBudgets("Busy day", missing.measure, budgets, () => {}, { "frames while dragging": 20 })).rejects.toThrow(OverBudgetError);
  });

  it("names the tries before an inconclusive runner in its message", async () => {
    const { measure } = answers([{ frames: 50 }, new RunnerTooSlowError("Inconclusive: the runner was slow.")]);
    const error = await measureWithinBudgets("Busy day", measure, budgets, () => {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RunnerTooSlowError);
    expect((error as Error).message).toBe("Inconclusive: the runner was slow. Before it: try 1: frames 50 ms (budget: under 34 ms).");
  });
});

// #704 and main runs after #706: the first whole try was over budget on 11 of 13 runs with the idle page smooth, as
// the first scroll, drag and drop run their code for the first time. A warm-up runs it once without counting it.
describe("the warm-up of a speed test", () => {
  const budgets = { frames: 34 };
  const answers = (list: Numbers[]) => {
    let index = 0;
    return { measure: () => Promise.resolve(list[Math.min(index++, list.length - 1)]), tried: () => index };
  };

  it("runs before the tries and never counts, even when it is over budget", async () => {
    const lines: string[] = [];
    const { measure, tried } = answers([{ frames: 67 }, { frames: 17 }]);
    expect(await measureWithinBudgets("Busy day", measure, budgets, (line) => lines.push(line), {}, 1)).toEqual({ frames: 17 });
    expect(tried()).toBe(2);
    expect(lines).toEqual([
      "Busy day, warm-up 1 of 1 (not measured): frames 67 ms (budget: under 34 ms).",
      "Busy day, try 1 of 3: frames 17 ms (budget: under 34 ms).",
    ]);
  });

  it("does not pass on its own: a warm-up within budget is still followed by a measured try", async () => {
    const { measure, tried } = answers([{ frames: 17 }, { frames: 67 }]);
    await expect(measureWithinBudgets("Busy day", measure, budgets, () => {}, {}, 1)).rejects.toThrow(OverBudgetError);
    expect(tried()).toBe(1 + MEASURE_TRIES);
  });

  it("keeps a real regression failing, with only the measured tries in the message", async () => {
    const { measure } = answers([{ frames: 67 }]);
    const error = await measureWithinBudgets("Busy day", measure, budgets, () => {}, {}, 1).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OverBudgetError);
    expect((error as Error).message).toBe(
      "Busy day was over budget on all 3 tries: try 1: frames 67 ms (budget: under 34 ms); try 2: frames 67 ms (budget: under 34 ms); try 3: frames 67 ms (budget: under 34 ms).",
    );
  });
});
