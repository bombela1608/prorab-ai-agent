import { describe, expect, it } from "vitest";
import { daysSince, FOLLOW_UP_DAYS, staleSince } from "./dashboard-followups-model";

// PILOT-F7.D18 (#528): the moment that makes a lead wait. The server finds the late tasks (#562).

const NOW = Date.parse("2026-12-20T18:00:00Z");
describe("the block Follow up", () => {
  it("waits for a lead without activity for three days", () => {
    expect(FOLLOW_UP_DAYS).toBe(3);
    expect(staleSince(NOW)).toBe("2026-12-17T18:00:00.000Z");
    expect(daysSince("2026-12-16T17:00:00Z", NOW)).toBe(4);
  });
});
