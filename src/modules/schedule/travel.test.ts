import { describe, expect, it } from "vitest";
import { distanceKm, gap, periodEnd, travelMinutes, TRAVEL_MIN_MINUTES, TRAVEL_UNKNOWN_MINUTES, type Place, type Stop } from "./travel";

// PILOT-B6, Decided: travel is the straight line at 35 km per hour, at least 10 minutes, 30 if a position is unknown,
// none at the same address.

const LOOP = { latitude: 41.8789, longitude: -87.6359 };
/** About 20 km north of LOOP: one degree of latitude is 111.2 km. */
const NORTH = { latitude: LOOP.latitude + 20 / 111.195, longitude: LOOP.longitude };

const at = (key: string | null, position: Place["position"]): Place => ({ key, position });
const ZONE = "America/Chicago";
const stop = (id: string, from: string, to: string, place: Place): Stop => ({ id, startsAt: new Date(from), endsAt: new Date(to), place, timeZone: ZONE });

describe("travel minutes", () => {
  it("takes the straight line at 35 km per hour, rounded up", () => {
    expect(distanceKm(LOOP, NORTH)).toBeCloseTo(20, 1);
    // 20 km at 35 km per hour are 34.3 minutes.
    expect(travelMinutes(at("address:a", LOOP), at("address:b", NORTH))).toBe(35);
  });

  it("is at least 10 minutes between two places, and none at the same place", () => {
    const nextDoor = { latitude: LOOP.latitude + 0.001, longitude: LOOP.longitude };
    expect(travelMinutes(at("address:a", LOOP), at("address:b", nextDoor))).toBe(TRAVEL_MIN_MINUTES);
    expect(travelMinutes(at("address:a", LOOP), at("address:a", LOOP))).toBe(0);
    expect(travelMinutes(at("address:a", null), at("address:a", null))).toBe(0);
  });

  it("is 30 minutes when a position is not known", () => {
    expect(travelMinutes(at("address:a", null), at("address:b", NORTH))).toBe(TRAVEL_UNKNOWN_MINUTES);
    expect(travelMinutes(at("address:a", LOOP), at("location:c", null))).toBe(TRAVEL_UNKNOWN_MINUTES);
  });

  it("is none to or from a remote visit", () => {
    expect(travelMinutes(at(null, null), at("address:b", NORTH))).toBe(0);
  });
});

describe("the gap between two visits", () => {
  const first = stop("1", "2027-03-02T15:00:00Z", "2027-03-02T16:00:00Z", at("address:a", LOOP));

  it("counts the minutes needed and free on the same day", () => {
    expect(gap(first, stop("2", "2027-03-02T16:20:00Z", "2027-03-02T17:00:00Z", at("address:b", NORTH)))).toEqual({ neededMinutes: 35, freeMinutes: 20 });
  });

  it("counts nothing between two days of the location, which the way home separates", () => {
    // 09:00 in Chicago the next morning.
    expect(gap(first, stop("2", "2027-03-03T15:00:00Z", "2027-03-03T16:00:00Z", at("address:b", NORTH)))).toBeNull();
  });

  it("ends the period after the travel, at the latest when the next visit starts", () => {
    const roomy = stop("2", "2027-03-02T17:00:00Z", "2027-03-02T18:00:00Z", at("address:b", NORTH));
    expect(periodEnd(first, roomy).toISOString()).toBe("2027-03-02T16:35:00.000Z");
    const tight = stop("2", "2027-03-02T16:20:00Z", "2027-03-02T17:00:00Z", at("address:b", NORTH));
    expect(periodEnd(first, tight).toISOString()).toBe("2027-03-02T16:20:00.000Z");
    expect(periodEnd(first, undefined)).toEqual(first.endsAt);
  });
});
