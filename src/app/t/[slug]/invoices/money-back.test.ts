import { describe, expect, it } from "vitest";
import { creditNoteMax, creditNotePreview, creditedOf, refundOutcomes, refundParts, refundable } from "./money-back";

const n = (value: number) => BigInt(value);

describe("refundable", () => {
  it("is the payment less the refunds that did not fail", () => {
    expect(refundable(n(22_000), [{ amount: { amount: "5000" } }, { amount: { amount: "3000" }, failedAt: "2026-12-01T00:00:00Z" }])).toBe(n(17_000));
    expect(refundable(n(22_000), [])).toBe(n(22_000));
    expect(refundable(n(1_000), [{ amount: { amount: "1000" } }])).toBe(n(0));
  });
});

describe("refundParts", () => {
  it("gives back the credit of the customer first", () => {
    expect(refundParts(n(8_000), n(3_000))).toEqual({ fromCredit: n(3_000), fromInvoice: n(5_000) });
    expect(refundParts(n(2_000), n(3_000))).toEqual({ fromCredit: n(2_000), fromInvoice: n(0) });
    expect(refundParts(n(8_000), n(0))).toEqual({ fromCredit: n(0), fromInvoice: n(8_000) });
  });
});

describe("refundOutcomes", () => {
  it("keeps the balance with a credit note, and adds the invoice part when the customer still owes it", () => {
    const outcome = refundOutcomes(n(8_000), n(0), n(0));
    expect(outcome.creditNote).toEqual({ balance: n(0), creditNote: n(8_000) });
    expect(outcome.owed).toEqual({ balance: n(8_000) });
  });

  it("leaves the invoice alone for the part taken from credit", () => {
    const outcome = refundOutcomes(n(8_000), n(3_000), n(1_000));
    expect(outcome.creditNote).toEqual({ balance: n(1_000), creditNote: n(5_000) });
    expect(outcome.owed).toEqual({ balance: n(6_000) });
  });
});

describe("credit notes", () => {
  it("allow at most the total less the earlier credit notes", () => {
    expect(creditNoteMax(n(22_000), creditedOf([{ amount: { amount: "4000" } }]))).toBe(n(18_000));
    expect(creditNoteMax(n(1_000), n(2_000))).toBe(n(0));
  });

  it("turn money paid above the new total into credit of the customer", () => {
    expect(creditNotePreview(n(22_000), n(0), n(22_000), n(4_000))).toEqual({ owed: n(18_000), balance: n(0), credit: n(4_000) });
  });

  it("lower the balance of an invoice that is not paid in full", () => {
    expect(creditNotePreview(n(22_000), n(0), n(10_000), n(4_000))).toEqual({ owed: n(18_000), balance: n(8_000), credit: n(0) });
    expect(creditNotePreview(n(22_000), n(2_000), n(19_000), n(4_000))).toEqual({ owed: n(16_000), balance: n(0), credit: n(3_000) });
  });
});
