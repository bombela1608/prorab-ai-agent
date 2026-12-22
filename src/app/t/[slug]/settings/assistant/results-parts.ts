import { DAY_MS } from "@/platform/time/units";

// The numbers of the results of AI (PILOT-F3.7, #411), as aiResults gives them.

/** The page shows the last week, as the story asks. */
export const RESULTS_DAYS = 7;

export interface AiResultNumbers {
  conversations: number;
  solvedAlone: number;
}

/** The last RESULTS_DAYS days up to now, as aiResults takes them. */
export function resultsPeriod(now: number = Date.now()): { from: string; to: string } {
  return { from: new Date(now - RESULTS_DAYS * DAY_MS).toISOString(), to: new Date(now).toISOString() };
}

/** The share solved alone in whole percent, or null without conversations. */
export function solvedShare(results: AiResultNumbers): number | null {
  if (results.conversations === 0) return null;
  return Math.round((results.solvedAlone / results.conversations) * 100);
}
