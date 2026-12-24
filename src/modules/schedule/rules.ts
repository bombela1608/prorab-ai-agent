// Rules of visits and time off that both the pages and the server use. See MVP-B7 in docs/milestones/mvp/backend.md.

/** The kinds of time off in the MVP. Time off is approved when the office saves it. */
export const TIME_OFF_KINDS = ["vacation", "sick", "unpaid", "other"] as const;
export type TimeOffKind = (typeof TIME_OFF_KINDS)[number];

export const isTimeOffKind = (value: unknown): value is TimeOffKind => TIME_OFF_KINDS.includes(value as TimeOffKind);

/** A held time is kept this long while the order is made. See "Values" in docs/milestones/README.md. */
export const HOLD_MINUTES = 10;
/** Free times start on quarter hours, and visits move in these steps. */
export const SLOT_STEP_MINUTES = 15;
/** `slots` answers at most this many start times. */
export const SLOT_LIMIT = 50;
/** A start this long ago still counts as now; earlier is refused with `time_past`. */
export const PAST_START_MINUTES = 15;
/** A reported step may be this far ahead, and counts as now. */
export const STEP_AHEAD_MINUTES = 5;
/** A reported step may be this long after it happened. */
export const STEP_LATE_HOURS = 24;
/** The duration when the services name none, in minutes. */
export const FALLBACK_DURATION_MINUTES = 60;
/** Longest period of `slots` and `timeOff`. These lists have no pages, so the period bounds their size. */
export const LIST_PERIOD_MAX_DAYS = 62;
/** The kind of time off that people without shift.manage see: sick leave is health data. */
export const HIDDEN_TIME_OFF_KIND = "absent";
/** The permission that shows the real kind of time off. */
export const TIME_OFF_KIND_PERMISSION = "shift.manage";
/** Longest reason or note of a visit. See "Texts" in docs/milestones/README.md#values. */
export const VISIT_TEXT_MAX = 2000;

/**
 * Why a step of the visit's own is refused, whatever its status: "departed" needs a visit at an address with an
 * employee, "started" an employee. Null if the visit itself allows it. The command and `allowedEvents` both use it,
 * so a step that would be refused is not offered (#253).
 */
export function visitStepRefusal(event: string, visit: { kind: string; employees: number }): string | null {
  if (event === "departed" && (visit.kind !== "on_site" || visit.employees === 0)) return "Only a visit at an address with an employee has this step.";
  if (event === "started" && visit.employees === 0) return "The visit has no employee.";
  return null;
}

/**
 * The longest shift. A shift is one working day, also through the night; a longer one would be a mistake of input, and
 * free times read shifts a day at a time (PILOT-B6).
 */
export const SHIFT_MAX_HOURS = 24;

/** The longest name of a skill, as other names in the catalog. */
export const SKILL_NAME_MAX = 200;

/** The longest name of a service area, as other names in the catalog. */
export const AREA_NAME_MAX = 200;

/** The longest postal code. The longest in use have 10 characters (US ZIP+4, Brazil); a little room for others. */
export const POSTAL_CODE_MAX = 12;

/**
 * The most postal codes in one area. A large city has a few hundred; the list is read whole for each online booking,
 * so it stays small.
 */
export const POSTAL_CODES_MAX = 1_000;
