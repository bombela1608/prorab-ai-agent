import { GeocodeCommand, GeoPlacesClient } from "@aws-sdk/client-geo-places";
import { addressLine, GeocoderUnavailableError, LOCATE_TIMEOUT_MS, type Geocoder, type Position } from "./types";

// The adapter `amazon-location`: the Places API (version 2) of Amazon Location Service in our AWS account (PILOT-B6).
// It needs no resource such as a place index, only the IAM action geo-places:Geocode for the role of the worker.

export interface AmazonLocationSettings {
  /** The AWS region of the service, such as us-east-1. */
  region: string;
  /** Another address of the service, for the tests. Online the SDK finds it from the region. */
  endpoint?: string;
  /** Fixed keys, for the tests. Online the SDK takes the role of the task. */
  credentials?: { accessKeyId: string; secretAccessKey: string };
}

/** The service answers this for a request it cannot read, such as an address of signs only. Trying again cannot help. */
const NOT_AN_ADDRESS = "ValidationException";

const isPosition = (value: unknown): value is [number, number] =>
  Array.isArray(value) && value.length >= 2 && value.every((part) => typeof part === "number" && Number.isFinite(part));

/** Geocoder that asks Amazon Location Service for the best match of the address, one request per call. */
export function createAmazonLocationGeocoder(settings: AmazonLocationSettings): Geocoder {
  const client = new GeoPlacesClient({
    region: settings.region,
    endpoint: settings.endpoint,
    credentials: settings.credentials,
    // The worker tries again later, so one call makes one request.
    maxAttempts: 1,
  });
  return {
    async locate(address, options = {}) {
      let items;
      try {
        const answer = await client.send(
          new GeocodeCommand({
            // Only the address goes to the service: no name, phone or company.
            QueryText: addressLine(address),
            MaxResults: 1,
            // The position is saved with the address, which the terms of the service allow only with this option.
            IntendedUse: "Storage",
          }),
          { abortSignal: AbortSignal.timeout(options.timeoutMs ?? LOCATE_TIMEOUT_MS) },
        );
        items = answer.ResultItems ?? [];
      } catch (error) {
        if ((error as { name?: unknown }).name === NOT_AN_ADDRESS) return null;
        throw new GeocoderUnavailableError({ cause: error });
      }
      const position = items[0]?.Position;
      if (!isPosition(position)) return null;
      // The service gives longitude first.
      const [longitude, latitude]: number[] = position;
      return { latitude, longitude } satisfies Position;
    },
  };
}
