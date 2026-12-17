// Rules of visits and time off that both the pages and the server use. See MVP-B7 in docs/milestones/mvp/backend.md.

/** The kinds of time off in the MVP. Time off is approved when the office saves it. */
export const TIME_OFF_KINDS = ["vacation", "sick", "unpaid", "other"] as const;
export type TimeOffKind = (typeof TIME_OFF_KINDS)[number];

export const isTimeOffKind = (value: unknown): value is TimeOffKind => TIME_OFF_KINDS.includes(value as TimeOffKind);
