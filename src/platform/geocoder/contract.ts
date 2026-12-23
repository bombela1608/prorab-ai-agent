import { describe, expect, it } from "vitest";
import { GeocoderUnavailableError, type GeoAddress, type Geocoder } from "./types";

export interface GeocoderHarness {
  geocoder: Geocoder;
  /** An address that the geocoder knows. */
  known: GeoAddress;
  /** An address that the geocoder does not know. */
  unknown: GeoAddress;
  /** A geocoder whose service cannot be reached, or undefined for an adapter without a network. */
  broken?(): Geocoder;
  /** A geocoder whose service takes the request and never answers, or undefined for an adapter without a network. */
  silent?(): Geocoder;
}

const PRIVATE_LINE = "17 Private Customer Lane";

/** Tests that every Geocoder adapter must pass. */
export function geocoderContract(name: string, harness: () => GeocoderHarness) {
  describe(`Geocoder contract: ${name}`, () => {
    it("finds a position on the earth for a known address, the same each time", async () => {
      const { geocoder, known } = harness();
      const first = await geocoder.locate(known);
      expect(first).not.toBeNull();
      expect(Math.abs(first!.latitude)).toBeLessThanOrEqual(90);
      expect(Math.abs(first!.longitude)).toBeLessThanOrEqual(180);
      expect(await geocoder.locate({ ...known })).toEqual(first);
    });

    it("gives no position for an unknown address", async () => {
      const { geocoder, unknown } = harness();
      expect(await geocoder.locate(unknown)).toBeNull();
    });

    it("reports a service that cannot be reached with GeocoderUnavailableError, without the address", async ({ skip }) => {
      const { broken, known } = harness();
      if (!broken) return skip("has no network");
      const failure = await broken().locate({ ...known, line1: PRIVATE_LINE }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(GeocoderUnavailableError);
      expect((failure as Error).message).not.toContain("Private Customer");
    });

    it("gives up after the timeout of the caller", async ({ skip }) => {
      const { silent, known } = harness();
      if (!silent) return skip("has no network");
      const started = Date.now();
      const failure = await silent().locate(known, { timeoutMs: 200 }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(GeocoderUnavailableError);
      expect(Date.now() - started).toBeLessThan(2_000);
    });
  });
}
