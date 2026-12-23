import { config } from "@/platform/config";
import { createAmazonLocationGeocoder } from "./amazon-location";
import { createFakeGeocoder } from "./fake";
import { createSimulatedGeocoder } from "./simulated";
import { GeocoderUnavailableError, type Geocoder } from "./types";

export { addressLine, GeocoderUnavailableError, LOCATE_TIMEOUT_MS, type GeoAddress, type Geocoder, type Position } from "./types";

/**
 * A geocoder for a process without GEOCODER_ADAPTER: it never answers. Addresses then have no position, and travel takes
 * 30 minutes (PILOT-B6). Online the setting waits for the IAM action in infra/.
 */
function createMissingGeocoder(): Geocoder {
  return {
    async locate() {
      throw new GeocoderUnavailableError();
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
