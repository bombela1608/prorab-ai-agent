import type { QuoteStatus } from "@/generated/graphql/staff";
import { dateInZone } from "@/platform/time/zones";
import { DAY_MS } from "@/platform/time/units";
import { formatCalendarDate } from "@/ui/format";
import { t } from "@/ui/messages";

// What the list of quotes shows (PILOT-F4). The rules are those of PILOT-B4; the server decides, these only show.

/** The views of the list, each with its filter. Ended holds every end of the quote workflow. */
export const QUOTE_VIEWS = {
  open: { status: ["DRAFT", "SENT"] },
  toApprove: { status: ["PENDING_APPROVAL"] },
  accepted: { status: ["ACCEPTED"] },
  ended: { status: ["DECLINED", "EXPIRED", "SUPERSEDED", "WITHDRAWN"] },
  all: {},
} satisfies Record<string, { status?: QuoteStatus[] }>;
export type QuoteView = keyof typeof QUOTE_VIEWS;
export const VIEW_PARAM = "view";
// Own keys only: `in` is also true for names of every object, such as ?view=toString (#156).
export const isQuoteView = (value: unknown): value is QuoteView => typeof value === "string" && Object.hasOwn(QUOTE_VIEWS, value);

/** The list opens with To approve if any quote waits there, otherwise with Open. */
export function firstView(toApprove: number): QuoteView {
  return toApprove > 0 ? "toApprove" : "open";
}

const noonOf = (date: string) => Date.parse(`${date.slice(0, 10)}T12:00:00Z`);

/**
 * The last day of a quote, and for a sent one how many days the customer has left to answer, counted in the zone of the
 * company: "December 25, 2026 · 5 days left". Other statuses show the date only: the customer cannot answer them now.
 */
export function validityText(quote: { status: string; validUntil: string }, zone: string, now: number): string {
  const date = formatCalendarDate(quote.validUntil);
  if (quote.status !== "SENT") return date;
  const left = Math.round((noonOf(quote.validUntil) - noonOf(dateInZone(new Date(now), zone))) / DAY_MS);
  if (left <= 0) return t("quotes.lastDay", { date });
  if (left === 1) return t("quotes.oneDayLeft", { date });
  return t("quotes.daysLeft", { date, days: left });
}
