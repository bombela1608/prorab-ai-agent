import { createHash } from "node:crypto";
import { addressLine, type Geocoder, type Position } from "./types";

// The Geocoder of a local machine (docs/architecture.md#local-stack): a position from the address alone, without a
// network call, so travel times can be tried without AWS. Decided in PILOT-B6.

/** The fixed centre of every simulated position: the Loop in Chicago, where the demo company works. */
export const SIMULATED_CENTRE: Position = { latitude: 41.8781, longitude: -87.6298 };
/** Every simulated position lies within this distance of SIMULATED_CENTRE. */
export const SIMULATED_RADIUS_KM = 15;
/** An address with this word has no position, to try the travel time of an unknown position. */
export const NOWHERE = /\bnowhere\b/i;

/** Kilometres in one degree of latitude. */
const KM_PER_DEGREE = 111.32;
/** The largest number that 6 bytes of the hash hold, plus 1. */
const SIX_BYTES = 2 ** 48;

/** Two numbers from 0 to below 1 that the address decides, the same in every process. */
function seeded(text: string): [number, number] {
  const digest = createHash("sha256").update(text.trim().toLowerCase()).digest();
  return [digest.readUIntBE(0, 6) / SIX_BYTES, digest.readUIntBE(6, 6) / SIX_BYTES];
}

/** A point within SIMULATED_RADIUS_KM of the centre, the same for the same address. */
export function simulatedPosition(text: string, centre: Position = SIMULATED_CENTRE): Position {
  const [first, second] = seeded(text);
  // The square root spreads the points evenly over the circle, not crowded at its middle.
  const distance = SIMULATED_RADIUS_KM * Math.sqrt(first);
  const angle = 2 * Math.PI * second;
  const latitude = centre.latitude + (distance * Math.cos(angle)) / KM_PER_DEGREE;
  const longitude = centre.longitude + (distance * Math.sin(angle)) / (KM_PER_DEGREE * Math.cos((centre.latitude * Math.PI) / 180));
  return { latitude, longitude };
}

/**
 * The Geocoder of GEOCODER_ADAPTER=simulated, around SIMULATED_CENTRE. The settings refuse it online; there only the demo
 * company uses it, around its own centre.
 */
export function createSimulatedGeocoder(options: { centre?: Position } = {}): Geocoder {
  return {
    async locate(address) {
      const line = addressLine(address);
      return NOWHERE.test(line) ? null : simulatedPosition(line, options.centre);
    },
  };
}
