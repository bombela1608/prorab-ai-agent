import { addressLine, GeocoderUnavailableError, type GeoAddress, type Geocoder, type Position } from "./types";

// The Geocoder of tests (docs/architecture.md#interfaces): positions in memory, and failures on demand.

export interface FakeGeocoder extends Geocoder {
  /** The addresses looked up so far, oldest first, each in one line. */
  readonly lookups: string[];
  /** Gives an address a position. Every other address has none. */
  place(address: GeoAddress, position: Position): void;
  /** Makes every call fail at once until `recover`, as when the service is switched off. */
  stop(): void;
  /** Makes every call wait until its timeout and fail, until `recover`, as when the service does not answer. */
  hang(): void;
  recover(): void;
}

const key = (address: GeoAddress) => addressLine(address).toLowerCase();

export function createFakeGeocoder(): FakeGeocoder {
  const positions = new Map<string, Position>();
  const lookups: string[] = [];
  let mode: "up" | "stopped" | "hanging" = "up";
  return {
    lookups,
    place(address, position) {
      positions.set(key(address), position);
    },
    stop() {
      mode = "stopped";
    },
    hang() {
      mode = "hanging";
    },
    recover() {
      mode = "up";
    },
    async locate(address, options = {}) {
      if (mode === "hanging") {
        await new Promise((resolve) => setTimeout(resolve, options.timeoutMs ?? 0));
        throw new GeocoderUnavailableError();
      }
      if (mode === "stopped") throw new GeocoderUnavailableError();
      lookups.push(addressLine(address));
      return positions.get(key(address)) ?? null;
    },
  };
}
