import { describe, expect, it } from "vitest";
import { daysLeft, daysSent, endsSoon, waitingQuotes, WAITING_QUOTES_MAX } from "./dashboard-quotes-model";

// PILOT-F7.D15 (#525): which quotes the block shows and the days it names.

const ZONE = "America/Chicago";
// December 20, 2026, 12:00 in Chicago.
const NOW = Date.parse("2026-12-20T18:00:00Z");
const quote = (id: string, status: string, sentAt: string | null, validUntil = "2027-01-10") => ({ id, status, sentAt, viewedAt: null, validUntil });

describe("waitingQuotes", () => {
  it("keeps sent quotes only, oldest sent first, at most five", () => {
    const quotes = [
      quote("approval", "PENDING_APPROVAL", null),
      quote("draft", "DRAFT", null),
      ...Array.from({ length: 6 }, (_, index) => quote(`q${index}`, "SENT", `2026-12-${String(18 - index).padStart(2, "0")}T15:00:00Z`)),
    ];
    const shown = waitingQuotes(quotes);
    expect(shown).toHaveLength(WAITING_QUOTES_MAX);
    expect(shown.map((entry) => entry.id)).toEqual(["q5", "q4", "q3", "q2", "q1"]);
  });
});

describe("days", () => {
  it("counts days sent and left in the zone of the company", () => {
    // Sent late on December 17 in Chicago, which is already December 18 in UTC.
    expect(daysSent(quote("a", "SENT", "2026-12-18T04:00:00Z"), ZONE, NOW)).toBe(3);
    expect(daysSent(quote("b", "SENT", "2026-12-20T15:00:00Z"), ZONE, NOW)).toBe(0);
    expect(daysLeft(quote("c", "SENT", null, "2026-12-30"), ZONE, NOW)).toBe(10);
    expect(daysLeft(quote("d", "SENT", null, "2026-12-20"), ZONE, NOW)).toBe(0);
  });

  it("marks two days left or fewer as ending soon", () => {
    expect(endsSoon(quote("a", "SENT", null, "2026-12-22"), ZONE, NOW)).toBe(true);
    expect(endsSoon(quote("b", "SENT", null, "2026-12-23"), ZONE, NOW)).toBe(false);
  });
});
