import { dateInZone } from "@/platform/time/zones";
import { DAY_MS } from "@/platform/time/units";

// The block "Quotes with customers" of the dashboard (PILOT-F7.D15, #525). Its rows come from the quotes list.

/** How many quotes the block shows. */
export const WAITING_QUOTES_MAX = 5;
/** Sent quotes wait for the customer's answer. A quote to approve is the block "To approve" (D11). */
export const WAITING_QUOTE_STATUSES = ["SENT"] as const;
/** Quotes read to find the oldest: one page of the list, which is newest first. */
export const WAITING_QUOTES_READ = 50;
/** A quote with this many days left or fewer carries "Ends soon". */
export const ENDS_SOON_DAYS = 2;

export interface WaitingQuote {
  id: string;
  status: string;
  sentAt?: string | null;
  viewedAt?: string | null;
  validUntil: string;
}

const noonOf = (date: string) => Date.parse(`${date.slice(0, 10)}T12:00:00Z`);
const today = (zone: string, now: number) => dateInZone(new Date(now), zone);

/** Whole days since the quote was sent, in the zone of the company: 0 on the day it was sent. */
export function daysSent(quote: WaitingQuote, zone: string, now: number): number {
  if (!quote.sentAt) return 0;
  return Math.max(0, Math.round((noonOf(today(zone, now)) - noonOf(dateInZone(new Date(quote.sentAt), zone))) / DAY_MS));
}

/** Days the customer has left to answer, counted as on the quotes list: 0 on the last day. */
export function daysLeft(quote: WaitingQuote, zone: string, now: number): number {
  return Math.max(0, Math.round((noonOf(quote.validUntil) - noonOf(today(zone, now))) / DAY_MS));
}

export const endsSoon = (quote: WaitingQuote, zone: string, now: number) => daysLeft(quote, zone, now) <= ENDS_SOON_DAYS;

/** The sent quotes, oldest sent first, at most WAITING_QUOTES_MAX. */
export function waitingQuotes<Quote extends WaitingQuote>(quotes: readonly Quote[]): Quote[] {
  const sentAt = (quote: Quote) => Date.parse(quote.sentAt ?? "") || Number.MAX_SAFE_INTEGER;
  return quotes
    .filter((quote) => (WAITING_QUOTE_STATUSES as readonly string[]).includes(quote.status))
    .toSorted((a, b) => sentAt(a) - sentAt(b) || a.id.localeCompare(b.id))
    .slice(0, WAITING_QUOTES_MAX);
}
