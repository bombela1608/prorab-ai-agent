import { describe, expect, it } from "vitest";
import { draftOf, inputOf, linesOf, sameDraft } from "./quote-draft";

// PILOT-F4.2: the draft as the editor holds it, and what it saves.

const quote = {
  customer: { id: "c1" },
  location: { id: "l1" },
  address: null,
  validUntil: "2027-01-19",
  message: "Thanks for asking",
  lines: [
    { id: "q1", catalogItem: { id: "s1" }, quantity: "2", unitPrice: { amount: "14000" }, discount: { amount: "500" } },
    { id: "q2", catalogItem: null, quantity: "1", unitPrice: { amount: "9900" }, discount: null },
  ],
};

describe("the draft of a quote", () => {
  it("starts from the saved lines, with amounts as people type them", () => {
    expect(linesOf(quote)).toEqual([
      { key: "q1", itemId: "s1", quantity: "2", unitPrice: "140.00", discount: "5.00" },
      { key: "q2", itemId: "", quantity: "1", unitPrice: "99.00", discount: "" },
    ]);
  });

  it("saves every complete line, the last day and the message, with the customer and location it has", () => {
    const draft = draftOf(quote);
    expect(inputOf(quote, { ...draft, lines: draft.lines.slice(0, 1) }, "USD")).toEqual({
      customerId: "c1",
      leadId: null,
      locationId: "l1",
      addressId: null,
      validUntil: "2027-01-19",
      message: "Thanks for asking",
      lines: [{ catalogItemId: "s1", quantity: "2", unitPrice: { amount: "14000", currency: "USD" }, discount: { amount: "500", currency: "USD" } }],
    });
  });

  it("keeps the lead the quote started from in every save, since a save without it unlinks the lead", () => {
    const fromLead = { ...quote, lead: { id: "lead-1" } };
    const draft = draftOf(fromLead);
    expect(inputOf(fromLead, { ...draft, lines: draft.lines.slice(0, 1) }, "USD")).toMatchObject({ customerId: "c1", leadId: "lead-1" });
  });

  it("does not save while a line is not complete or a number cannot be read", () => {
    const draft = draftOf(quote);
    expect(inputOf(quote, draft, "USD")).toBeNull();
    expect(inputOf(quote, { ...draft, lines: [{ ...draft.lines[0], quantity: "two" }] }, "USD")).toBeNull();
    expect(inputOf(quote, { ...draft, lines: [{ ...draft.lines[0], unitPrice: "a lot" }] }, "USD")).toBeNull();
  });

  it("sees typing that ends where it started as no change", () => {
    const draft = draftOf(quote);
    expect(sameDraft(draft, { ...draft, message: "Thanks for asking" })).toBe(true);
    expect(sameDraft(draft, { ...draft, message: "Thanks!" })).toBe(false);
  });
});
