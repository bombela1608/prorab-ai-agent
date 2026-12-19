import { describe, expect, it } from "vitest";
import { contactLines, dueOnIssue, dueText, firstView, invoiceZone, isInvoiceView, issuePreview, locationOf, mainEmail, paidOn, type Invoice } from "./invoice-model";

const ZONE = "America/Chicago";
const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });

function invoice(fields: Partial<Invoice> = {}): Invoice {
  return {
    id: "i1",
    status: "OPEN",
    isOverdue: false,
    dueAt: "2026-12-31T05:59:59.999Z",
    customer: { id: "c1", displayName: "Maria", contacts: [], addresses: [] },
    order: null,
    lines: [
      { id: "l1", description: "Drain cleaning", quantity: "1", unitPrice: usd(14_000), discount: null, taxRate: "0.08875", total: usd(14_000) },
      { id: "l2", description: "Camera check", quantity: "1", unitPrice: usd(8_000), discount: null, taxRate: "0.08875", total: usd(8_000) },
    ],
    payments: [],
    total: usd(23_953),
    balance: usd(23_953),
    ...fields,
  } as unknown as Invoice;
}

describe("the invoice list", () => {
  it("opens with Overdue if there are any, otherwise with Open", () => {
    expect(firstView(1)).toBe("overdue");
    expect(firstView(0)).toBe("open");
  });

  it("shows the due date and how late it is, in the time zone", () => {
    const now = Date.parse("2026-12-17T18:00:00Z");
    expect(dueText(invoice(), ZONE, now)).toBe("December 30, 2026");
    expect(dueText(invoice({ isOverdue: true, dueAt: "2026-12-13T05:59:59.999Z" }), ZONE, now)).toBe("December 12, 2026 · 5 days late");
    expect(dueText(invoice({ dueAt: null }), ZONE, now)).toBe("");
  });
});

describe("issuing", () => {
  // #243: the document shows the phone and email of the company under its address, when it gave them.
  it("shows the phone and email of the company that it gave, phone first", () => {
    const settings = [
      { key: "onboarding.closed", value: true },
      { key: "company.contact", value: { phone: "(312) 555-0100", email: "office@bright.example" } },
    ];
    expect(contactLines(settings)).toEqual(["(312) 555-0100", "office@bright.example"]);
    expect(contactLines([{ key: "company.contact", value: { phone: "", email: "office@bright.example" } }])).toEqual(["office@bright.example"]);
    expect(contactLines([])).toEqual([]);
  });

  it("draws the final document: tax per line, total, the money taken for the order and the balance left", () => {
    const order = {
      id: "o1",
      number: "SO-1",
      status: "COMPLETED",
      location: null,
      address: null,
      payments: [
        { id: "p1", status: "SUCCEEDED", unallocated: usd(3_000) },
        // Money of a partly refunded payment still counts, as on the server; a failed one does not.
        { id: "p3", status: "PARTIALLY_REFUNDED", unallocated: usd(2_000) },
        { id: "p2", status: "FAILED", unallocated: usd(900) },
      ],
    };
    const preview = issuePreview(invoice({ order } as unknown as Partial<Invoice>));
    expect(preview.lines.map((line) => [line.tax, line.gross])).toEqual([
      [BigInt(1243), BigInt(15_243)],
      [BigInt(710), BigInt(8_710)],
    ]);
    expect([preview.total, preview.paid, preview.balance]).toEqual([BigInt(23_953), BigInt(5_000), BigInt(18_953)]);
  });

  it("is due 14 days later and goes to the main email", () => {
    expect(dueOnIssue(ZONE, Date.parse("2026-12-18T05:00:00Z"))).toBe("December 31, 2026");
    const contacts = [
      { kind: "EMAIL", value: "old@a.example", isPrimary: false },
      { kind: "EMAIL", value: "main@a.example", isPrimary: true },
    ];
    expect(mainEmail({ id: "c", displayName: "M", contacts, addresses: [] } as unknown as Invoice["customer"])).toBe("main@a.example");
    expect(mainEmail({ id: "c", displayName: "M", contacts: [], addresses: [] } as unknown as Invoice["customer"])).toBeNull();
  });

  it("issues an invoice without an order from the oldest location, as the server does", () => {
    const north = { id: "b", name: "North", createdAt: "2026-01-02T00:00:00Z", address: null };
    const south = { id: "a", name: "South", createdAt: "2026-03-01T00:00:00Z", address: null };
    // The list comes newest first; the server takes the oldest (billing.ts locationOfInvoice).
    expect(locationOf(invoice({ order: null } as unknown as Partial<Invoice>), [south, north])?.name).toBe("North");
  });

  it("counts only the parts of payments on this invoice that were not taken back", () => {
    const payments = [
      {
        id: "p1",
        status: "SUCCEEDED",
        allocations: [
          { invoice: { id: "i1" }, amount: usd(3_000) },
          { invoice: { id: "other" }, amount: usd(500) },
        ],
      },
      { id: "p2", status: "FAILED", allocations: [{ invoice: { id: "i1" }, amount: usd(1_000) }] },
      // A disputed payment is still on the invoice until the dispute ends, as the server counts it.
      { id: "p3", status: "DISPUTED", allocations: [{ invoice: { id: "i1" }, amount: usd(700) }] },
    ];
    expect(paidOn(invoice({ payments } as unknown as Partial<Invoice>))).toBe(BigInt(3_700));
  });
});

// #156: findings of the review of the invoice pages.

describe("the time zone of an invoice (#156)", () => {
  const locations = [
    { id: "b", createdAt: "2026-02-01T00:00:00Z", timeZone: "America/New_York" },
    { id: "a", createdAt: "2026-01-01T00:00:00Z", timeZone: "America/Los_Angeles" },
  ];
  it("is the zone of its order's location, else of the oldest location, as the server sets the due date", () => {
    expect(invoiceZone({ order: { location: { timeZone: "Europe/Berlin" } } }, locations, ZONE)).toBe("Europe/Berlin");
    expect(invoiceZone({ order: null }, locations, ZONE)).toBe("America/Los_Angeles");
    expect(invoiceZone({ order: null }, [], ZONE)).toBe(ZONE);
  });

  it("shows the due date the server set at the end of a day in that zone", () => {
    // The end of December 30 in Los Angeles is already December 31 in New York.
    const dueAt = "2026-12-31T07:59:59.999Z";
    const zone = invoiceZone({ order: null }, locations, "America/New_York");
    expect(dueText({ dueAt, isOverdue: false }, zone, Date.parse("2026-12-17T18:00:00Z"))).toBe("December 30, 2026");
  });
});

describe("the view of the list (#156)", () => {
  it("is one of the views, not a name every object has", () => {
    expect(isInvoiceView("open")).toBe(true);
    expect(isInvoiceView("toString")).toBe(false);
    expect(isInvoiceView("constructor")).toBe(false);
  });
});
