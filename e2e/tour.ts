/**
 * Messages for a tour step that a demo test did not reach (review of #692). Without them, a failed tour said only that
 * a locator was not visible, so the log did not show which step broke or on which page the tour stood.
 */

/** No element of the step's `data-tour` on the page. */
export function tourStepMissing(tour: string, index: number, steps: readonly string[], url: string): string {
  return `${tour} tour step ${index + 1} of ${steps.length}: no element [data-tour="${steps[index]}"] on ${new URL(url).pathname}`;
}

/** The step's box has no button to the next step. */
export function tourNextMissing(tour: string, index: number, steps: readonly string[], url: string): string {
  return `${tour} tour step ${index + 1} of ${steps.length} (${steps[index]}): its box has no button Next on ${new URL(url).pathname}`;
}

/**
 * Waits for a check of a tour step, and when it fails, throws with the message built after the wait: the tour may have
 * moved on while Playwright waited, and the message must name the page the test was on when it gave up.
 */
export async function tourCheck(check: Promise<void>, message: () => string): Promise<void> {
  try {
    await check;
  } catch (error) {
    throw new Error(`${message()}\n${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}
