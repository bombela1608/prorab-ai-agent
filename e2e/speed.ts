// Helpers of the tests that measure time (tag @speed, #79). A shared CI runner is sometimes so busy that it cannot draw
// even an idle page at 60 frames a second (run 51162946442: 50 ms frames on both tries). A budget measured there says
// nothing about the page. So a speed test first measures the idle page, and measures the page itself only on a runner
// that draws the idle page smoothly. If the runner stays too slow on every look, the test fails as inconclusive: it
// never passes without a measurement.
//
// Even on a runner that draws the idle page smoothly, one measurement is noisy: the first one of a job missed the
// drag budget in 14 of 63 CI runs (main run 51211008748: frames of 50 ms against 34), while a second one in the same
// job mostly kept it (17 ms). So the budgets are measured up to MEASURE_TRIES times, and the test passes on the first
// try within all of them. A real regression is slow on every try, so it still fails, with every try in the message.
import { appendFileSync } from "node:fs";
import type { Page } from "@playwright/test";

/** One frame at 60 frames a second, with room for timer jitter: an idle page on a free runner stays within it, in ms. */
export const IDLE_FRAME_MS = 20;
/** How long the idle page is watched, in ms: about 60 frames. */
export const IDLE_WATCH_MS = 1000;
/** Looks at the idle page before the test gives up as inconclusive. */
export const IDLE_LOOKS = 3;
/** Pause between two looks, in ms, so a short burst of other work on the runner can end. */
export const IDLE_PAUSE_MS = 5000;

/** Measured tries of a speed test before it fails as over budget. */
export const MEASURE_TRIES = 3;

/** The frame within which 95 % of the frames came, in ms. */
export function percentile95(frames: number[]): number {
  if (frames.length === 0) return Number.POSITIVE_INFINITY;
  const sorted = [...frames].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]);
}

/** The runner was too slow on every look: the budgets of the test could not be measured. */
export class RunnerTooSlowError extends Error {}

/**
 * Looks at the idle page up to IDLE_LOOKS times and returns the 95th percentile of its frames once it is within
 * IDLE_FRAME_MS. Throws RunnerTooSlowError, with every look, when it never is.
 */
export async function waitForSmoothRunner(look: () => Promise<number[]>, pause: (ms: number) => Promise<void>, log: (line: string) => void): Promise<number> {
  const seen: number[] = [];
  for (let index = 1; index <= IDLE_LOOKS; index++) {
    const idle = percentile95(await look());
    seen.push(idle);
    log(`Idle page, look ${index} of ${IDLE_LOOKS}: 95 % of frames within ${idle} ms (smooth: ${IDLE_FRAME_MS} ms or less).`);
    if (idle <= IDLE_FRAME_MS) return idle;
    if (index < IDLE_LOOKS) await pause(IDLE_PAUSE_MS);
  }
  throw new RunnerTooSlowError(
    `Inconclusive: the runner drew the idle page with 95 % of frames within ${seen.join(", ")} ms on ${IDLE_LOOKS} looks, slower than ${IDLE_FRAME_MS} ms. The budgets were not measured.`,
  );
}

/** Every try of the speed test was over one of its budgets: the page itself is slow. */
export class OverBudgetError extends Error {}

/** Measured numbers of one try, in ms, by name. */
export type Numbers = Record<string, number>;

function numbersLine(numbers: Numbers, budgets: Numbers): string {
  return Object.entries(budgets)
    .map(([name, budget]) => `${name} ${numbers[name]} ms (budget: under ${budget} ms)`)
    .join(", ");
}

/**
 * Measures up to MEASURE_TRIES times and returns the numbers of the first try that is under every budget. Throws
 * OverBudgetError, with every try, when none is. A RunnerTooSlowError of a try is not a measurement and is thrown on,
 * with the tries before it in its message. `minimums` are counts that a try must reach, such as the frames between the
 * pick-up and the drop: a try with fewer has had fewer chances to meet a slow frame, so it is no measurement and never
 * within (review of #706). `warmUps` runs the measurement that many times first and only logs it: the first run of
 * a page's code is slow on its own (compiled on first use by the dev server, cold in the browser), which is no
 * regression. The budgets and the number of measured tries stay the same, so a real regression still fails.
 */
export async function measureWithinBudgets(
  name: string,
  measure: () => Promise<Numbers>,
  budgets: Numbers,
  log: (line: string) => void,
  minimums: Numbers = {},
  warmUps = 0,
): Promise<Numbers> {
  for (let index = 1; index <= warmUps; index++) {
    const numbers = await measure();
    log(`${name}, warm-up ${index} of ${warmUps} (not measured): ${numbersLine(numbers, budgets)}.`);
  }
  const tries: string[] = [];
  for (let index = 1; index <= MEASURE_TRIES; index++) {
    let numbers: Numbers;
    try {
      numbers = await measure();
    } catch (error) {
      if (error instanceof RunnerTooSlowError && tries.length > 0) throw new RunnerTooSlowError(`${error.message} Before it: ${tries.join("; ")}.`);
      throw error;
    }
    const short = Object.entries(minimums).filter(([key, minimum]) => !(numbers[key] >= minimum));
    const counts = Object.entries(minimums).map(([key, minimum]) => `${key} ${numbers[key]} (at least ${minimum})`);
    const line = [numbersLine(numbers, budgets), ...counts].join(", ");
    tries.push(`try ${index}: ${line}`);
    const within = short.length === 0 && Object.entries(budgets).every(([key, budget]) => numbers[key] < budget);
    const verdict = short.length > 0 ? ": too few to measure." : within ? "." : ": over budget.";
    log(`${name}, try ${index} of ${MEASURE_TRIES}: ${line}${verdict}`);
    if (within) return numbers;
  }
  throw new OverBudgetError(`${name} was over budget on all ${MEASURE_TRIES} tries: ${tries.join("; ")}.`);
}

/** The frame times of the page while nothing happens on it. */
export function idleFrames(page: Page): Promise<number[]> {
  return page.evaluate(
    (watchMs) =>
      new Promise<number[]>((done) => {
        const frames: number[] = [];
        let last = performance.now();
        const end = last + watchMs;
        const frame = (now: number) => {
          frames.push(now - last);
          last = now;
          if (now < end) requestAnimationFrame(frame);
          else done(frames);
        };
        requestAnimationFrame(frame);
      }),
    IDLE_WATCH_MS,
  );
}

/** A line in the log, and in the summary of the CI job when there is one. */
export function report(line: string) {
  console.log(line);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) appendFileSync(summary, `- ${line}\n`);
}
