import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAmazonLocationGeocoder } from "./amazon-location";
import { geocoderContract } from "./contract";
import { addressLine } from "./types";

// The service needs an AWS account and costs money per request, so the contract runs against a stand-in that answers
// the route /v2/geocode as the Places API does. The real service is tried by hand on staging (see the PR of #446).

const known = { line1: "233 S Wacker Dr", city: "Chicago", region: "IL", postalCode: "60606", country: "US" };
const unknown = { line1: "1 Unknown Way", city: "Chicago", region: "IL", postalCode: "60601", country: "US" };
const unreadable = { line1: "!!!", city: "???", country: "US" };
// Fixed keys that sign the requests to the stand-in. They open nothing.
const credentials = { accessKeyId: "AKIDSTANDIN", secretAccessKey: "stand-in-secret" };

let silent: Server;
let standIn: Server;
let silentUrl = "";
let standInUrl = "";
const requests: Record<string, unknown>[] = [];

const listen = async (server: Server) => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

beforeAll(async () => {
  silent = createServer(() => {});
  silentUrl = await listen(silent);
  standIn = createServer((request, response) => {
    let body = "";
    request.on("data", (part: Buffer) => (body += part.toString()));
    request.on("end", () => {
      const query = JSON.parse(body) as { QueryText?: string };
      requests.push(query);
      const json = (status: number, value: unknown, headers: Record<string, string> = {}) =>
        response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value));
      if (request.method !== "POST" || request.url !== "/v2/geocode" || !request.headers.authorization?.startsWith("AWS4-HMAC-SHA256")) {
        json(403, { message: "Forbidden" }, { "x-amzn-errortype": "AccessDeniedException" });
      } else if (query.QueryText === addressLine(unreadable)) {
        json(400, { message: "Invalid query" }, { "x-amzn-errortype": "ValidationException" });
      } else if (query.QueryText === addressLine(known)) {
        json(200, { PricingBucket: "Core", ResultItems: [{ PlaceId: "p1", PlaceType: "PointAddress", Title: "233 S Wacker Dr", Position: [-87.6359, 41.8789], MatchScores: { Overall: 1 } }] });
      } else {
        json(200, { PricingBucket: "Core", ResultItems: [] });
      }
    });
  });
  standInUrl = await listen(standIn);
});

afterAll(async () => {
  for (const server of [silent, standIn]) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

const at = (endpoint: string) => createAmazonLocationGeocoder({ region: "us-east-1", endpoint, credentials });

geocoderContract("amazon-location with a stand-in of the service", () => ({
  geocoder: at(standInUrl),
  known,
  unknown,
  // Port 1 is never the service, so the request fails at once.
  broken: () => at("http://127.0.0.1:1"),
  silent: () => at(silentUrl),
}));

describe("amazon-location geocoder", () => {
  it("sends only the address, asks for one result and stores it", async () => {
    requests.length = 0;
    await at(standInUrl).locate(known);
    expect(requests).toEqual([{ QueryText: "233 S Wacker Dr, Chicago, IL 60606, US", MaxResults: 1, IntendedUse: "Storage" }]);
  });

  it("reads longitude first, as the service gives it", async () => {
    expect(await at(standInUrl).locate(known)).toEqual({ latitude: 41.8789, longitude: -87.6359 });
  });

  it("gives no position for a query the service cannot read, so the worker does not try it again", async () => {
    expect(await at(standInUrl).locate(unreadable)).toBeNull();
  });
});
