import type { LeadStatus } from "@/generated/graphql/staff";
import { isLate, type TaskRow } from "./tasks/task-model";

// The block "Follow up" of the first screen (PILOT-F7.D18, #528): open leads with no change for some days, and the
// person's late tasks.

/** A lead counts as waiting for a follow-up after this many days without a change (decided on #528). */
export const FOLLOW_UP_DAYS = 3;
/** Leads, and late tasks, that the block shows each. */
export const FOLLOW_UP_ROWS = 5;
/** The statuses of a lead in an open stage: not won, lost or disqualified. */
export const OPEN_LEAD_STATUSES: LeadStatus[] = ["NEW", "CONTACTED", "QUALIFIED", "QUOTED"];

const DAY_MS = 86_400_000;

/** The moment before which a lead has had no change for FOLLOW_UP_DAYS. */
export const staleSince = (now: number) => new Date(now - FOLLOW_UP_DAYS * DAY_MS).toISOString();

/** Whole days since a moment. */
export const daysSince = (instant: string, now: number) => Math.floor((now - Date.parse(instant)) / DAY_MS);

/** The late tasks of the person, the one due longest ago first, at most FOLLOW_UP_ROWS. */
export function lateTasks<Row extends Pick<TaskRow, "dueAt" | "doneAt">>(rows: readonly Row[], now: number): Row[] {
  return rows
    .filter((row) => isLate(row, now))
    .sort((a, b) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!))
    .slice(0, FOLLOW_UP_ROWS);
}
