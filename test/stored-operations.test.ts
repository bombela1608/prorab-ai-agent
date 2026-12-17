import { persistedExchange } from "@urql/exchange-persisted";
import { cacheExchange, Client, fetchExchange } from "urql";
import { describe, expect, it } from "vitest";
import { CalendarTimeOffDocument, ScheduleChangedDocument } from "@/generated/graphql/staff";
import { operationHash, operationText } from "../scripts/operations";

// The browser names stored operations by hash, and production runs nothing else. The hash urql sends must be the one
// scripts/operations.ts stores, for queries, mutations and the subscriptions of live updates.

/** The hashes a client with the exchanges of src/ui/data/client.tsx sends. */
function sentHashes() {
  const hashes: string[] = [];
  const fetch = async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { extensions?: { persistedQuery?: { sha256Hash: string } } };
    if (body.extensions?.persistedQuery) hashes.push(body.extensions.persistedQuery.sha256Hash);
    return new Response(JSON.stringify({ data: null }), { headers: { "content-type": "application/json" } });
  };
  const client = new Client({
    url: "http://test/t/alpha/graphql",
    exchanges: [cacheExchange, persistedExchange({ preferGetForPersistedQueries: false, enableForSubscriptions: true }), fetchExchange],
    fetchSubscriptions: true,
    fetch: fetch as typeof globalThis.fetch,
  });
  return { client, hashes };
}

describe("stored operations", () => {
  it("are named by the hash that urql sends, for a query and for a subscription", async () => {
    const { client, hashes } = sentHashes();
    await client.query(CalendarTimeOffDocument, { period: { from: "2026-12-17T00:00:00Z", to: "2026-12-18T00:00:00Z" } }).toPromise();
    const subscription = client.subscription(ScheduleChangedDocument, { locationId: null }).subscribe(() => {});
    await new Promise((resolve) => setTimeout(resolve, 50));
    subscription.unsubscribe();
    expect(hashes).toContain(operationHash(operationText(CalendarTimeOffDocument)));
    expect(hashes).toContain(operationHash(operationText(ScheduleChangedDocument)));
  });
});
