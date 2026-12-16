import { z } from "zod";

/** Weekdays of `business_hours.weekly`, in this order. */
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** Longest name of a holiday or other exception. See "Texts" in docs/milestones/README.md#values. */
export const EXCEPTION_NAME_MAX = 200;

// "24:00" is allowed only as the end of a day.
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const END_OF_DAY = "24:00";

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

const interval = z.object({
  from: z.string().regex(TIME),
  to: z.string().refine((value) => TIME.test(value) || value === END_OF_DAY),
});

// An empty list means closed. Intervals end after they start and do not overlap.
const day = z.array(interval).superRefine((intervals, issues) => {
  intervals.forEach((current, index) => {
    if (TIME.test(current.from) && minutes(current.to) <= minutes(current.from)) {
      issues.addIssue({ code: "custom", path: [index, "to"], message: "The end must be later than the start." });
    }
  });
  const sorted = intervals.map((value, index) => ({ ...value, index })).sort((a, b) => minutes(a.from) - minutes(b.from));
  for (let i = 1; i < sorted.length; i += 1) {
    if (minutes(sorted[i].from) < minutes(sorted[i - 1].to)) {
      issues.addIssue({ code: "custom", path: [sorted[i].index, "from"], message: "Intervals of one day must not overlap." });
    }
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
        issues.addIssue({ code: "custom", path: ["exceptions", index, "date"], message: "A date can have only one exception." });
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
