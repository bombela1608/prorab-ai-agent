import { describe, expect, it } from "vitest";
import { paymentHref, recentPaymentsPeriod, RECENT_PAYMENTS_DAYS } from "./recent-payments-model";

const customer = { id: "c1" };
const ALL = { invoices: true, orders: true, customers: true };

describe("paymentHref", () => {
  it("opens the invoice that the payment paid", () => {
    expect(paymentHref("alpha", { customer, order: { id: "o1" }, allocations: [{ invoice: { id: "i1" } }] }, ALL)).toBe("/t/alpha/invoices/i1");
  });

  it("opens the order when the money is not on an invoice yet", () => {
    expect(paymentHref("alpha", { customer, order: { id: "o1" }, allocations: [] }, ALL)).toBe("/t/alpha/orders/o1");
  });

  it("opens the customer when there is neither", () => {
    expect(paymentHref("alpha", { customer, order: null, allocations: [] }, ALL)).toBe("/t/alpha/customers/c1");
  });
});

describe("paymentHref without every page", () => {
  const paid = { customer, order: { id: "o1" }, allocations: [{ invoice: { id: "i1" } }] };

  it("skips a page the person may not open", () => {
    expect(paymentHref("alpha", paid, { ...ALL, invoices: false })).toBe("/t/alpha/orders/o1");
    expect(paymentHref("alpha", paid, { invoices: false, orders: false, customers: true })).toBe("/t/alpha/customers/c1");
  });

  it("gives no link when the person may open none of them", () => {
    expect(paymentHref("alpha", paid, { invoices: false, orders: false, customers: false })).toBeNull();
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
