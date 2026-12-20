import { z } from "zod";

/** Weekdays of `business_hours.weekly`, in this order. */
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** Longest name of a holiday or other exception. See "Texts" in docs/milestones/README.md#values. */
export const EXCEPTION_NAME_MAX = 200;

// "24:00" is allowed only as the end of a day.
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const END_OF_DAY = "24:00";

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** One interval of opening hours, such as 09:00 to 17:00. */
export interface Interval {
  from: string;
  to: string;
}

/**
 * Why an interval of a day is refused, as the `reason` of the error:
 * - `after_midnight`: the end is before the start, so the work goes past midnight. It belongs to the next day.
 * - `ends_at_start`: the end equals the start.
 * - `overlap`: the interval starts before an earlier one ends.
 */
export type IntervalProblem = { index: number; part: "from" | "to"; reason: "after_midnight" | "ends_at_start" | "overlap" };

/** The problems of the intervals of one day. Times that are not HH:MM are left to the format check. */
export function dayProblems(intervals: readonly Interval[]): IntervalProblem[] {
  const valid = (value: Interval) => TIME.test(value.from) && (TIME.test(value.to) || value.to === END_OF_DAY);
  const problems: IntervalProblem[] = [];
  intervals.forEach((current, index) => {
    if (!valid(current)) return;
    if (minutes(current.to) < minutes(current.from)) problems.push({ index, part: "to", reason: "after_midnight" });
    else if (minutes(current.to) === minutes(current.from)) problems.push({ index, part: "to", reason: "ends_at_start" });
  });
  const sorted = intervals
    .map((value, index) => ({ ...value, index }))
    .filter(valid)
    .sort((a, b) => minutes(a.from) - minutes(b.from) || a.index - b.index);
  for (let i = 1; i < sorted.length; i += 1) {
    if (minutes(sorted[i].from) < minutes(sorted[i - 1].to)) problems.push({ index: sorted[i].index, part: "from", reason: "overlap" });
  }
  return problems;
}

const PROBLEM_TEXT: Record<IntervalProblem["reason"], string> = {
  after_midnight: "Work after midnight is an interval of the next day.",
  ends_at_start: "The end must be later than the start.",
  overlap: "Intervals of one day must not overlap.",
};

const interval = z.object({
  from: z.string().regex(TIME),
  to: z.string().refine((value) => TIME.test(value) || value === END_OF_DAY),
});

// An empty list means closed. Intervals end after they start and do not overlap.
const day = z.array(interval).superRefine((intervals, issues) => {
  for (const problem of dayProblems(intervals)) {
    issues.addIssue({ code: "custom", path: [problem.index, problem.part], message: PROBLEM_TEXT[problem.reason], params: { reason: problem.reason } });
  }
});

const isoDate = z.string().refine((value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
});

/**
 * Opening hours in local time: intervals per weekday, plus exceptions by date.
 * Work after midnight is an interval of the next day. Changing them does not move existing visits.
 */
export const businessHoursSchema = z
  .object({
    weekly: z.object(Object.fromEntries(WEEKDAYS.map((d) => [d, day])) as Record<(typeof WEEKDAYS)[number], typeof day>).strict(),
    exceptions: z.array(z.object({ date: isoDate, name: z.string().min(1).max(EXCEPTION_NAME_MAX), hours: day }).strict()),
  })
  .strict()
  .superRefine((value, issues) => {
    const seen = new Set<string>();
    value.exceptions.forEach((exception, index) => {
      if (seen.has(exception.date)) {
        issues.addIssue({ code: "custom", path: ["exceptions", index, "date"], message: "A date can have only one exception.", params: { reason: "date_taken" } });
      }
      seen.add(exception.date);
    });
  });

export type BusinessHours = z.infer<typeof businessHoursSchema>;

/** Hours of a new location: closed every day, until the owner sets them. */
export const CLOSED_EVERY_DAY: BusinessHours = {
  weekly: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] },
  exceptions: [],
};

/** Weekdays by the number of Date.getUTCDay, from Sunday. */
const BY_DAY_NUMBER = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/**
 * The opening hours of a local date, in minutes since midnight: the exception of the date, else those of its weekday.
 * The free times (MVP-B7) and the calendar (MVP-F7) use this one rule.
 */
export function openIntervalsOn(hours: Pick<BusinessHours, "weekly"> & { exceptions?: BusinessHours["exceptions"] }, date: string): { from: number; to: number }[] {
  const exception = hours.exceptions?.find((entry) => entry.date === date);
  const weekday = BY_DAY_NUMBER[new Date(`${date}T00:00:00Z`).getUTCDay()];
  const intervals = exception ? exception.hours : (hours.weekly[weekday] ?? []);
  return intervals.map((entry) => ({ from: minutes(entry.from), to: minutes(entry.to) })).sort((a, b) => a.from - b.from);
}

/** Length of an ISO date, such as 2026-12-25. */
const ISO_DATE_LENGTH = 10;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const intervalsOf = (value: unknown): Interval[] => (Array.isArray(value) ? value.map((entry) => ({ from: text(record(entry).from), to: text(record(entry).to) })) : []);

/**
 * Stored opening hours in the shape of the form of a location (#378): every weekday a list and the exceptions a list.
 * A day stored as null or left out is closed. A wrong time stays as it is, so its field shows it; a shape the form has
 * no field for would otherwise stop the save without a word.
 */
export function hoursForForm(value: unknown): BusinessHours {
  const stored = record(value);
  const weekly = record(stored.weekly);
  return {
    weekly: Object.fromEntries(WEEKDAYS.map((weekday) => [weekday, intervalsOf(weekly[weekday])])) as BusinessHours["weekly"],
    exceptions: (Array.isArray(stored.exceptions) ? stored.exceptions : []).map((entry) => {
      const exception = record(entry);
      return { date: text(exception.date).slice(0, ISO_DATE_LENGTH), name: text(exception.name), hours: intervalsOf(exception.hours) };
    }),
  };
}
