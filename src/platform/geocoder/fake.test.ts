import { describe, expect, it } from "vitest";
import { geocoderContract } from "./contract";
import { createFakeGeocoder } from "./fake";
import { GeocoderUnavailableError } from "./types";

const known = { line1: "233 S Wacker Dr", city: "Chicago", region: "IL", postalCode: "60606", country: "US" };
const unknown = { line1: "1 Unknown Way", city: "Chicago", region: "IL", postalCode: "60601", country: "US" };

const placed = () => {
  const geocoder = createFakeGeocoder();
  geocoder.place(known, { latitude: 41.8789, longitude: -87.6359 });
  return geocoder;
};

geocoderContract("fake", () => ({
  geocoder: placed(),
  known,
  unknown,
  broken: () => {
    const geocoder = placed();
    geocoder.stop();
    return geocoder;
  },
  silent: () => {
    const geocoder = placed();
    geocoder.hang();
    return geocoder;
  },
}));

describe("fake geocoder", () => {
  it("records each lookup and works again after recover", async () => {
    const geocoder = placed();
    geocoder.stop();
    await expect(geocoder.locate(known)).rejects.toBeInstanceOf(GeocoderUnavailableError);
    geocoder.recover();
    expect(await geocoder.locate({ ...known, city: "CHICAGO" })).toEqual({ latitude: 41.8789, longitude: -87.6359 });
    expect(geocoder.lookups).toEqual(["233 S Wacker Dr, CHICAGO, IL 60606, US"]);
  });
});
