import { NextResponse } from "next/server";
import { mockEnabled, newMockRecord } from "@/mocks/api";
import { FRESH_RECORDS, type FreshKind } from "@/mocks/fresh";

/**
 * Makes a record in alpha that one e2e test changes, so neither another test nor a retry of the same test finds it
 * changed: `{ kind: "order" | "invoice" | "notification", ...fields }` (src/mocks/fresh.ts). Answers its ids and numbers.
 */
export async function POST(request: Request) {
  if (!mockEnabled()) return new NextResponse(null, { status: 404 });
  const { kind, ...input } = (await request.json().catch(() => ({}))) as { kind?: string } & Record<string, unknown>;
  if (!kind || !(kind in FRESH_RECORDS)) return new NextResponse("Unknown kind", { status: 400 });
  return NextResponse.json(newMockRecord(kind as FreshKind, input));
}
