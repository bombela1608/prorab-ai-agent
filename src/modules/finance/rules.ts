// Values of invoices and payments: MVP-B8 in docs/milestones/mvp/backend.md and "Values" in docs/milestones/README.md.

/** Invoice numbers are INV-1, INV-2 and so on, per company, given when an invoice is issued. */
export const INVOICE_NUMBERS = { kind: "invoice", prefix: "INV-" };
/** Credit note numbers are CN-1, CN-2 and so on, per company (PILOT-B5). */
export const CREDIT_NOTE_NUMBERS = { kind: "credit_note", prefix: "CN-" };
/** Receipt numbers are R-1, R-2 and so on, per company, one for each received payment (PILOT-B5). */
export const RECEIPT_NUMBERS = { kind: "receipt", prefix: "R-" };
/** An invoice is due 14 days after it is issued, at the end of that day in the time zone of its location. */
export const INVOICE_DUE_DAYS = 14;
/** Longest reason of a void invoice or a payment taken back, and longest note. See "Texts" in the values. */
export const REASON_MAX = 2000;
/** Longest description of an invoice line, as of an order line. */
export const DESCRIPTION_MAX = 2000;

/** Statuses of an invoice that has a number: it was issued and is not void. */
export const ISSUED_STATUSES = ["open", "partially_paid", "paid", "uncollectible"];
/** Statuses of an issued invoice that still waits for money. */
export const UNPAID_STATUSES = ["open", "partially_paid"];
/** Statuses of a payment whose money can be given back (PILOT-B5). */
export const REFUNDABLE_PAYMENT_STATUSES = ["succeeded", "partially_refunded"];
/** Methods of a payment that the payment provider took. Their refunds go through it; others are only recorded. */
export const PROVIDER_METHODS = ["card", "wallet"];
/** Statuses of an invoice that takes a payment: a written-off one still does (PILOT-B5). */
export const PAYABLE_STATUSES = [...UNPAID_STATUSES, "uncollectible"];
/** Statuses that keep an order from being closed: something is still to issue or to pay. */
export const PENDING_STATUSES = ["draft", "open", "partially_paid"];

/** Payment statuses whose money counts: on an invoice, or kept for an order. */
export const COUNTING_PAYMENT_STATUSES = ["succeeded", "partially_refunded", "disputed"];

/**
 * Money on an invoice: its total less its credit notes and its balance once it is issued. A draft or a void invoice holds none. The page, the
 * PDF and the API show this one number.
 */
export function paidOf(status: string, total: bigint, balance: bigint, credited = BigInt(0)): bigint {
  return ISSUED_STATUSES.includes(status.toLowerCase()) ? total - credited - balance : BigInt(0);
}
