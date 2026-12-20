import { describe, expect, it } from "vitest";
import { paymentHref, recentPaymentsPeriod, RECENT_PAYMENTS_DAYS } from "./recent-payments-model";

const customer = { id: "c1" };

describe("paymentHref", () => {
  it("opens the invoice that the payment paid", () => {
    expect(paymentHref("alpha", { customer, order: { id: "o1" }, allocations: [{ invoice: { id: "i1" } }] })).toBe("/t/alpha/invoices/i1");
  });

  it("opens the order when the money is not on an invoice yet", () => {
    expect(paymentHref("alpha", { customer, order: { id: "o1" }, allocations: [] })).toBe("/t/alpha/orders/o1");
  });

  it("opens the customer when there is neither", () => {
    expect(paymentHref("alpha", { customer, order: null, allocations: [] })).toBe("/t/alpha/customers/c1");
  });
});

describe("recentPaymentsPeriod", () => {
  it("covers the last days up to now", () => {
    const now = Date.parse("2026-12-20T12:00:00Z");
    const period = recentPaymentsPeriod(now);
    expect(period.to).toBe("2026-12-20T12:00:00.000Z");
    expect(Date.parse(period.to) - Date.parse(period.from)).toBe(RECENT_PAYMENTS_DAYS * 86_400_000);
  });
});
