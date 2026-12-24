// Money given back on an invoice (PILOT-F5, #388): refunds, credit notes and "Will not be paid". The numbers a person
// sees before the last click, worked out as PILOT-B5 does: the credit of the customer is given back first, then the
// part of the invoice; a credit note lowers what the invoice asks for, and money paid above it becomes credit.

const ZERO = BigInt(0);

const max = (a: bigint, b: bigint) => (a > b ? a : b);
const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** A refund of a payment, as far as the dialog needs it. A failed refund gives nothing back. */
export interface RefundRow {
  amount: { amount: string };
  failedAt?: string | null;
}

/** What is left of a payment to give back: its amount less the refunds that did not fail. */
export function refundable(amount: bigint, refunds: readonly RefundRow[]): bigint {
  const given = refunds.filter((refund) => !refund.failedAt).reduce((sum, refund) => sum + BigInt(refund.amount.amount), ZERO);
  return max(ZERO, amount - given);
}

/** The two parts of a refund: first the credit of the customer, then the money of the invoice. */
export function refundParts(amount: bigint, customerCredit: bigint): { fromCredit: bigint; fromInvoice: bigint } {
  const fromCredit = min(max(ZERO, customerCredit), amount);
  return { fromCredit, fromInvoice: amount - fromCredit };
}

/**
 * The balance of the invoice after the refund, for both answers to "Does the customer still owe this amount?". No: a
 * credit note of the invoice part is made and the balance stays. Yes: the invoice part is owed again.
 */
export function refundOutcomes(amount: bigint, customerCredit: bigint, invoiceBalance: bigint) {
  const { fromCredit, fromInvoice } = refundParts(amount, customerCredit);
  return {
    fromCredit,
    fromInvoice,
    creditNote: { balance: invoiceBalance, creditNote: fromInvoice },
    owed: { balance: invoiceBalance + fromInvoice },
  };
}

/** The most a new credit note may be: the total of the invoice less its earlier credit notes. */
export function creditNoteMax(total: bigint, credited: bigint): bigint {
  return max(ZERO, total - credited);
}

/**
 * The invoice after a credit note of `amount`, tax included. What is paid above the new total becomes credit of the
 * customer; otherwise the balance gets smaller.
 */
export function creditNotePreview(total: bigint, credited: bigint, paid: bigint, amount: bigint) {
  const owed = total - credited - amount;
  return { owed, balance: max(ZERO, owed - paid), credit: max(ZERO, paid - owed) };
}

/** The sum of the credit notes of an invoice. */
export function creditedOf(creditNotes: readonly { amount: { amount: string } }[]): bigint {
  return creditNotes.reduce((sum, note) => sum + BigInt(note.amount.amount), ZERO);
}

/** Methods paid through Stripe: their refund goes back the same way and waits for Stripe. Others are handed over at once. */
export const PROVIDER_METHODS: readonly string[] = ["CARD", "WALLET"];
