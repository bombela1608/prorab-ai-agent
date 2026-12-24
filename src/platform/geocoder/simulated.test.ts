import { describe, expect, it } from "vitest";
import { geocoderContract } from "./contract";
import { createSimulatedGeocoder, SIMULATED_CENTRE, SIMULATED_RADIUS_KM, simulatedPosition } from "./simulated";

const known = { line1: "233 S Wacker Dr", city: "Chicago", region: "IL", postalCode: "60606", country: "US" };

geocoderContract("simulated", () => ({
  geocoder: createSimulatedGeocoder(),
  known,
  unknown: { line1: "1 Nowhere Road", city: "Chicago", region: "IL", postalCode: "60601", country: "US" },
}));

/** Distance in km on a sphere of the earth's mean radius. */
function kmBetween(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

describe("simulated geocoder", () => {
  it("puts 500 addresses within 15 km of the centre, spread over the whole circle", () => {
    const distances = Array.from({ length: 500 }, (_, index) => kmBetween(SIMULATED_CENTRE, simulatedPosition(`${index} Main St, Chicago`)));
    expect(Math.max(...distances)).toBeLessThanOrEqual(SIMULATED_RADIUS_KM + 0.05);
    // Evenly over the area, a quarter of the points lie within half the radius.
    const inner = distances.filter((distance) => distance < SIMULATED_RADIUS_KM / 2).length;
    expect(inner).toBeGreaterThan(90);
    expect(inner).toBeLessThan(160);
  });

  it("gives other addresses other positions, and ignores case and spaces", async () => {
    const geocoder = createSimulatedGeocoder();
    const first = await geocoder.locate(known);
    expect(await geocoder.locate({ ...known, line1: "235 S Wacker Dr" })).not.toEqual(first);
    expect(await geocoder.locate({ ...known, line1: " 233 s wacker dr ", city: "CHICAGO" })).toEqual(first);
  });

  it("puts the points around another centre when given one, as for the demo company", async () => {
    const centre = { latitude: 34.0522, longitude: -118.2437 };
    const position = await createSimulatedGeocoder({ centre }).locate(known);
    expect(kmBetween(centre, position!)).toBeLessThanOrEqual(SIMULATED_RADIUS_KM + 0.05);
    expect(kmBetween(SIMULATED_CENTRE, position!)).toBeGreaterThan(1_000);
  });

  it("knows Nowhere only as a whole word", async () => {
    const geocoder = createSimulatedGeocoder();
    expect(await geocoder.locate({ ...known, city: "NOWHERE" })).toBeNull();
    expect(await geocoder.locate({ ...known, line1: "5 Nowhereville Ave" })).not.toBeNull();
  });
});
