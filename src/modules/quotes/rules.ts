// Values of quotes: PILOT-B4 in docs/milestones/pilot/backend.md.

/** Quote numbers are Q-1, Q-2 and so on, per company. A revision keeps the number. */
export const QUOTE_NUMBERS = { kind: "quote", prefix: "Q-" };

/** A quote is valid for 30 days unless changed, until the end of its last day in the time zone of its location. Decided. */
export const QUOTE_VALID_DAYS = 30;

/** Longest message to the customer, as a note in "Texts" of docs/milestones/README.md#values. */
export const QUOTE_MESSAGE_MAX = 2000;
/** The longest note of an acceptance by phone. */
export const ACCEPT_NOTE_MAX = 2000;

/** A quote is open while it can still be sent, approved or accepted (docs/state-machines.md#lead). */
export const OPEN_QUOTE_STATUSES = ["draft", "pending_approval", "sent"] as const;

/** Statuses of a lead that a quote can be written for: not yet won, lost or disqualified. */
export const QUOTABLE_LEAD_STATUSES = ["new", "contacted", "qualified", "quoted"];

/** The permission that each event of a quote needs, for `allowedEvents`. Events without one come from the customer or a timer. */
export const QUOTE_EVENT_PERMISSIONS: Record<string, string> = {
  submitted: "quote.manage",
  approved: "quote.approve",
  rejected: "quote.approve",
  revised: "quote.manage",
  withdrawn: "quote.manage",
  accepted: "quote.manage",
};

/** Parts of ten thousand, so a share of a price is compared in whole numbers. */
const BASIS = BigInt(10_000);

/** How far a role may go without an approval. Null: no limit. */
export interface QuoteLimit {
  /** The largest discount of a line below the price list, in parts of ten thousand. */
  discountBasisPoints: bigint | null;
  /** The largest total, in minor units of the currency of the company. */
  total: bigint | null;
}

/**
 * The limits of each system role (PILOT-B4, decided): operations up to 10% discount and 10,000 in the currency of the
 * company, owner and admin without a limit. A role that is not named here, such as specialist, needs an approval for
 * every quote.
 */
export const QUOTE_LIMITS: Readonly<Record<string, QuoteLimit>> = {
  owner: { discountBasisPoints: null, total: null },
  admin: { discountBasisPoints: null, total: null },
  operations: { discountBasisPoints: BigInt(1_000), total: BigInt(1_000_000) },
};

/** A priced line as the limits see it: what the price list asks for the line, and what the line charges. */
export interface LimitLine {
  /** The price of the line at the price list; for a line without a list price, its quantity times its unit price. */
  listGross: bigint;
  /** What the line charges before tax: quantity times unit price, less its discount. */
  charged: bigint;
}

/**
 * Does a quote stay within a limit? The discount of each line is compared with the price list: a lower unit price counts
 * as a discount too (decided). Without a limit, always.
 */
export function withinLimit(limit: QuoteLimit | undefined, lines: readonly LimitLine[], total: bigint): boolean {
  if (!limit) return false;
  if (limit.total !== null && total > limit.total) return false;
  if (limit.discountBasisPoints === null) return true;
  return lines.every((line) => line.listGross <= BigInt(0) || (line.listGross - line.charged) * BASIS <= line.listGross * limit.discountBasisPoints!);
}

/** The event of the timer that ends a sent quote at the end of its last day. */
export const VALIDITY_ELAPSED = "validity_elapsed";

/** The action of the approval that a quote above the limits of its author waits for. */
export const QUOTE_SEND_ACTION = "quote.send";
