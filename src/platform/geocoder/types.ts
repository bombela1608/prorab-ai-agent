// The language of the Geocoder (PILOT-B6), without the choice of an adapter, so adapters and tests import it alone.

/** An address as the product stores it: the parts of AddressInput. */
export interface GeoAddress {
  line1: string;
  line2?: string | null;
  city: string;
  region?: string | null;
  postalCode?: string | null;
  /** ISO 3166-1 alpha-2, such as `US`. */
  country: string;
}

/** A point on the earth in degrees (WGS 84). */
export interface Position {
  latitude: number;
  longitude: number;
}

/** Finds the position of an address. See docs/architecture.md#interfaces. */
export interface Geocoder {
  /**
   * Returns the position of the address, or null when the service knows no such address. Throws
   * GeocoderUnavailableError when the service cannot be reached, refuses, or does not answer within `timeoutMs`.
   */
  locate(address: GeoAddress, options?: { timeoutMs?: number }): Promise<Position | null>;
}

/**
 * Thrown when the service for positions cannot be reached, does not answer in time, or refuses. The cause is the error
 * of the service. The message never contains the address, because it goes to logs and error reports.
 */
export class GeocoderUnavailableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("The service for positions did not answer.", options);
    this.name = "GeocoderUnavailableError";
  }
}

/** How long a lookup waits by default. The worker tries again later, so a slow service only delays the position. */
export const LOCATE_TIMEOUT_MS = 5_000;

/** The address in one line, such as "12 Main St, Chicago, IL 60601, US". It goes to the service and nowhere else. */
export function addressLine(address: GeoAddress): string {
  const place = [address.region, address.postalCode].map((part) => part?.trim()).filter(Boolean).join(" ");
  return [address.line1, address.line2, address.city, place, address.country]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(", ");
}
