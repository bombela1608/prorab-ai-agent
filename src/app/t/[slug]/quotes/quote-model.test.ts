import { describe, expect, it } from "vitest";
import { defaultValidUntil, isQuoteView, QUOTE_VIEWS, revisionsOf, validityText } from "./quote-model";

const ZONE = "America/Los_Angeles";
/** Noon of 2026-12-20 in Los Angeles. */
const NOW = Date.parse("2026-12-20T20:00:00Z");

describe("the views of the quotes (PILOT-F4)", () => {
  it("lists drafts and sent quotes as open, approvals apart, and every end under Ended", () => {
    expect(QUOTE_VIEWS.open.status).toEqual(["DRAFT", "SENT"]);
    expect(QUOTE_VIEWS.toApprove.status).toEqual(["PENDING_APPROVAL"]);
    expect(QUOTE_VIEWS.accepted.status).toEqual(["ACCEPTED"]);
    expect(QUOTE_VIEWS.ended.status).toEqual(["DECLINED", "EXPIRED", "SUPERSEDED", "WITHDRAWN"]);
    expect(QUOTE_VIEWS.all).toEqual({});
  });

  it("knows only its own views", () => {
    expect(isQuoteView("ended")).toBe(true);
    expect(isQuoteView("toString")).toBe(false);
  });
});

describe("validityText", () => {
  it("counts the days left of a sent quote in the zone of the company", () => {
    expect(validityText({ status: "SENT", validUntil: "2026-12-25" }, ZONE, NOW)).toBe("December 25, 2026 · 5 days left");
    expect(validityText({ status: "SENT", validUntil: "2026-12-21" }, ZONE, NOW)).toBe("December 21, 2026 · 1 day left");
    expect(validityText({ status: "SENT", validUntil: "2026-12-20" }, ZONE, NOW)).toBe("December 20, 2026 · last day today");
  });

  it("shows only the date when the customer cannot answer now", () => {
    expect(validityText({ status: "DRAFT", validUntil: "2026-12-25" }, ZONE, NOW)).toBe("December 25, 2026");
    expect(validityText({ status: "EXPIRED", validUntil: "2026-12-10" }, ZONE, NOW)).toBe("December 10, 2026");
  });
});

describe("a new quote and its revisions", () => {
  it("is valid for 30 days from today in the zone of its location", () => {
    expect(defaultValidUntil(ZONE, NOW)).toBe("2027-01-19");
    // 03:00 UTC on December 21 is still December 20 in Los Angeles.
    expect(defaultValidUntil(ZONE, Date.parse("2026-12-21T03:00:00Z"))).toBe("2027-01-19");
  });

  it("lists the revisions of one number in order, without other quotes of the customer", () => {
    const quotes = [
      { id: "b", number: "Q-1008", revision: 2 },
      { id: "x", number: "Q-1001", revision: 1 },
      { id: "a", number: "Q-1008", revision: 1 },
    ];
    expect(revisionsOf("Q-1008", quotes).map((quote) => quote.id)).toEqual(["a", "b"]);
  });
});
