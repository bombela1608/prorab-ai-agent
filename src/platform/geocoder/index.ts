import { config } from "@/platform/config";
import { isDemoCompany } from "@/platform/demo";
import { createAmazonLocationGeocoder } from "./amazon-location";
import { createFakeGeocoder } from "./fake";
import { createSimulatedGeocoder } from "./simulated";
import type { Geocoder, Position } from "./types";

export { addressLine, GeocoderUnavailableError, LOCATE_TIMEOUT_MS, type GeoAddress, type Geocoder, type Position } from "./types";

/**
 * A geocoder for a process without GEOCODER_ADAPTER: it knows no address. Addresses then have no position, and travel
 * to them is unknown (PILOT-B6). It answers null rather than failing, so every saved address is not tried again for
 * hours and reported as an error: nothing is down, the service is not set up. Online the setting waits for the IAM
 * action in infra/. Addresses saved before the setting is on get a position when they are saved again.
 */
export function createMissingGeocoder(): Geocoder {
  return {
    async locate() {
      return null;
    },
  };
}

let current: Geocoder | undefined;

/** Returns the geocoder that GEOCODER_ADAPTER selects. */
export function geocoder(): Geocoder {
  if (!current) {
    const settings = config();
    current =
      settings.GEOCODER_ADAPTER === "amazon-location"
        ? createAmazonLocationGeocoder({ region: settings.GEOCODER_REGION! })
        : settings.GEOCODER_ADAPTER === "simulated"
          ? createSimulatedGeocoder()
          : settings.GEOCODER_ADAPTER === "fake"
            ? createFakeGeocoder()
            : createMissingGeocoder();
  }
  return current;
}

/** Downtown Los Angeles, where the addresses of the demo company are (src/modules/demo/data.ts). */
export const DEMO_CENTRE: Position = { latitude: 34.0522, longitude: -118.2437 };

let demo: Geocoder | undefined;

/**
 * The geocoder for the addresses of a company: for a copy of the demo company the simulated one around DEMO_CENTRE, so
 * the demo makes no request to Amazon Location and still shows travel times (PILOT-B11), else the geocoder of
 * GEOCODER_ADAPTER. Cost: isDemoCompany.
 */
export async function geocoderFor(tenantId: string): Promise<Geocoder> {
  if (!(await isDemoCompany(tenantId))) return geocoder();
  demo ??= createSimulatedGeocoder({ centre: DEMO_CENTRE });
  return demo;
}

/**
 * Are positions of this company looked up? Yes with GEOCODER_ADAPTER, and always for a copy of the demo company. Without,
 * every address lacks a position, and travel is not checked rather than counted as 30 minutes (PILOT-B6, decided
 * 2026-12-22). Cost: isDemoCompany.
 */
export async function geocoderSetUp(tenantId: string): Promise<boolean> {
  return config().GEOCODER_ADAPTER !== undefined || (await isDemoCompany(tenantId));
}
