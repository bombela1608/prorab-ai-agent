import { afterEach, describe, expect, it, vi } from "vitest";
import { storeOf } from "./api";
import { TENANTS } from "./fixtures";

// The examples of the mock are made relative to today in the zone of the company. A server that runs past midnight
// there makes them again, or My visits shows no visit of today (work.spec failed so in CI after 00:00 in Los Angeles).

afterEach(() => {
  vi.useRealTimers();
});

describe("the mock store of a company", () => {
  it("is kept during a day and made again after midnight in the zone of the company", () => {
    const alpha = TENANTS[0];
    expect(alpha.timeZone).toBe("America/Los_Angeles");
    vi.useFakeTimers({ toFake: ["Date"] });
    // 23:58 in Los Angeles.
    vi.setSystemTime(new Date("2026-12-18T07:58:00Z"));
    const evening = storeOf(alpha.id);
    vi.setSystemTime(new Date("2026-12-18T07:59:30Z"));
    expect(storeOf(alpha.id)).toBe(evening);
    // 00:01 the next day.
    vi.setSystemTime(new Date("2026-12-18T08:01:00Z"));
    expect(storeOf(alpha.id)).not.toBe(evening);
  });
});
