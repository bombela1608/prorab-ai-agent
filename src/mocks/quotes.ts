import { newId } from "@/platform/ids";
import { DAY_MS } from "@/platform/time/units";
import { dateInZone } from "@/platform/time/zones";
import type { MockRecord } from "./store";

// The example quotes of alpha for the list of PILOT-F4: one or more in each view, a sent one with days left and one on its
// last day, and a quote replaced by its second revision. The list itself is the generic list of the mock, filtered by status.

/** How long a quote stays valid, as in "Quote valid until" in docs/state-machines.md. */
const VALID_DAYS = 30;
const FIRST_NUMBER = 1001;

const money = (cents: number) => ({ __typename: "Money", amount: String(cents), currency: "USD" });
const ref = (type: string, id: string) => ({ __ref: type, id });

interface Seed {
  status: string;
  /** Days from today to the last day; negative is past. */
  lastDayIn: number;
  description: string;
  cents: number;
  customer: number;
  revision?: number;
  /** The seed index of the quote this revision replaces. */
  revises?: number;
}

const SEEDS: Seed[] = [
  { status: "DRAFT", lastDayIn: VALID_DAYS, description: "Water heater replacement, 50 gal", cents: 245000, customer: 0 },
  { status: "SENT", lastDayIn: 5, description: "Kitchen drain line cleaning", cents: 32000, customer: 1 },
  { status: "SENT", lastDayIn: 0, description: "Sump pump install", cents: 118000, customer: 2 },
  { status: "PENDING_APPROVAL", lastDayIn: VALID_DAYS, description: "Whole-house repipe, PEX", cents: 980000, customer: 3 },
  { status: "ACCEPTED", lastDayIn: 12, description: "Garbage disposal swap", cents: 46000, customer: 0 },
  { status: "DECLINED", lastDayIn: 3, description: "Bathroom fan and duct", cents: 54000, customer: 1 },
  { status: "EXPIRED", lastDayIn: -4, description: "Gas line to the range", cents: 72000, customer: 2 },
  { status: "SUPERSEDED", lastDayIn: 9, description: "Tankless water heater", cents: 410000, customer: 3 },
  { status: "SENT", lastDayIn: 20, description: "Tankless water heater, with recirculation", cents: 455000, customer: 3, revision: 2, revises: 7 },
  { status: "WITHDRAWN", lastDayIn: 15, description: "Outdoor spigot", cents: 18000, customer: 0 },
];

/** The quotes of alpha for its customers and first location, in the zone of that location. */
export function quoteRecords(
  customers: MockRecord[],
  location: { id: string; timeZone: string },
  author: { id: string; name: string },
  now: number = Date.now(),
): Record<string, MockRecord[]> {
  if (customers.length === 0) return { Quote: [] };
  const today = Date.parse(`${dateInZone(new Date(now), location.timeZone)}T12:00:00Z`);
  const ids = SEEDS.map(() => newId());
  const quotes = SEEDS.map((seed, index): MockRecord => {
    const createdAt = new Date(now - (SEEDS.length - index) * DAY_MS).toISOString();
    const customer = customers[seed.customer % customers.length];
    const number = `Q-${FIRST_NUMBER + (seed.revises ?? index)}`;
    const total = money(seed.cents);
    const sent = seed.status !== "DRAFT" && seed.status !== "PENDING_APPROVAL";
    return {
      __typename: "Quote",
      id: ids[index],
      createdAt,
      updatedAt: createdAt,
      version: 1,
      number,
      revision: seed.revision ?? 1,
      status: seed.status,
      customer: ref("Customer", customer.id),
      location: ref("Location", location.id),
      lead: null,
      address: null,
      message: null,
      lines: [{ __typename: "DocumentLine", id: newId(), orderLineId: null, catalogItem: null, description: seed.description, quantity: "1", unitPrice: total, discount: null, taxRate: "0", total }],
      subtotal: total,
      discount: money(0),
      tax: money(0),
      total,
      validUntil: new Date(today + seed.lastDayIn * DAY_MS).toISOString().slice(0, 10),
      publicUrl: null,
      sentAt: sent ? createdAt : null,
      viewedAt: null,
      acceptedName: null,
      acceptedAt: null,
      declineReason: null,
      order: null,
      pdf: null,
      createdBy: { __typename: "Actor", type: "MEMBER", id: author.id, name: author.name },
      approval: null,
      supersedes: seed.revises === undefined ? null : ref("Quote", ids[seed.revises]),
      supersededBy: seed.status === "SUPERSEDED" ? ref("Quote", ids[SEEDS.findIndex((other) => other.revises === index)]) : null,
    };
  });
  return { Quote: quotes };
}
