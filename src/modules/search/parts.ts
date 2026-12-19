import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";

// What each module gives to the search (PILOT-B10): its records that match, in the range of the person.

/** Shorter texts find too much to be of use. The search field of the pages waits for this many characters too. */
export const SEARCH_MIN_CHARS = 2;

/** Records of each kind in one answer. */
export const SEARCH_PER_KIND = 5;

/** One record found: what the page shows, and whether its number was given exactly. */
export interface Found {
  type: string;
  id: string;
  label: string;
  /** Second line, such as a phone number or the name of the customer. */
  detail: string | null;
  /** The text was its number, such as INV-104: it comes first. */
  exact: boolean;
}

/** The part of one module. It returns at most SEARCH_PER_KIND records, and none without the permission to read them. */
export type SearchPart = (tx: Transaction, context: RequestContext, text: string) => Promise<Found[]>;

/**
 * A text that can be a part of a number, such as 104, INV-1 or so-12: only such a text is looked for in numbers.
 * Searches read through row security, where Postgres cannot use an index for ILIKE (it is not leakproof), so each
 * look into a column of numbers reads every record of the company; a name needs no such read.
 */
export function numberPiece(text: string): boolean {
  return /^[a-z]*-?\d+$/i.test(text);
}

/** A number with a prefix, such as INV-104 or SO-12. Such a text is also looked up exactly. */
export function numberOf(text: string): string | null {
  return /^[a-z]+-\d+$/i.test(text) ? text.toUpperCase() : null;
}
