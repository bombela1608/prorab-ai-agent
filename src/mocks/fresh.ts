import { newId } from "@/platform/ids";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { HOUR_MS } from "@/platform/time/units";
import { settleBalances } from "./invoices";
import { notice } from "./notifications";
import { nextWeekday, orderMaker } from "./orders";
import type { MockRecord, Store } from "./store";

// Records that one e2e test makes for itself in alpha (POST /mock/records), so the test changes nothing that another
// test or its own retry reads. One function for each kind of record; each answers the ids and numbers the test needs.

/** Which day a visit is on: today, the next weekday, or this many days from today. */
export type FreshDay = "today" | "weekday" | number;

export interface FreshVisitInput {
  status?: string;
  day?: FreshDay;
  /** The time of day in the time zone of alpha, as "15:00". */
  time: string;
  minutes?: number;
  employee?: string;
}

export interface FreshOrderInput {
  customer?: string;
  services?: string[];
  status?: string;
  name?: string;
  visit?: FreshVisitInput;
}

export interface FreshInvoiceInput {
  customer?: string;
  services?: string[];
  status?: "OPEN" | "PARTIALLY_PAID" | "PAID" | "DRAFT";
  /** Days until it is due; less than 0 for an invoice that is late. */
  dueInDays?: number;
  /** Cash taken on the invoice, in cents. */
  cash?: number;
}

/**
 * A fresh order is dated this long ago, behind every seed record: lists show the newest first, and the seed records
 * that other tests read stay on their first page however many fresh ones a run makes.
 */
const FRESH_HOURS_AGO = 24 * 365;

const ref = (type: string, id: string) => ({ __ref: type, id });
const money = (amount: bigint | number) => ({ __typename: "Money", amount: String(amount), currency: "USD" });
const named = (store: Store, type: string, field: string, name: string) => {
  const record = store.all(type).find((entry) => entry[field] === name);
  if (!record) throw new Error(`No ${type} is named ${name}.`);
  return record;
};
const amountOf = (value: unknown) => BigInt((value as { amount: string }).amount);

/** Makes orders, visits and invoices in the store with the next numbers. */
function makerFor(store: Store) {
  const [location] = store.all("Location");
  const numbers = (type: string, prefix: string) => Math.max(0, ...store.all(type).map((record) => Number(String(record.number ?? "").replace(prefix, "")) || 0));
  const maker = orderMaker({
    location,
    now: Date.now(),
    add: (record) => void store.put(record),
    orderNumber: () => `SO-${numbers("SalesOrder", "SO-") + 1}`,
    invoiceNumber: () => `INV-${numbers("Invoice", "INV-") + 1}`,
  });
  const zone = String(location.timeZone);
  const today = dateInZone(new Date(), zone);
  const at = (day: FreshDay, time: string) => {
    const offset = day === "today" ? 0 : day === "weekday" ? nextWeekday(today) : day;
    const date = new Date(Date.parse(`${today}T12:00:00Z`) + offset * 24 * HOUR_MS).toISOString().slice(0, 10);
    return zonedToUtcOrThrow(date, time, zone);
  };
  return { ...maker, at };
}

function newOrder(store: Store, input: FreshOrderInput, status: string) {
  const maker = makerFor(store);
  const services = (input.services ?? ["Camera check"]).map((name) => named(store, "CatalogItem", "name", name) as unknown as Parameters<typeof maker.order>[0]["lines"][number]);
  const order = maker.order({ customer: named(store, "Customer", "displayName", input.customer ?? "Kim Moss"), status, lines: services, hoursAgo: FRESH_HOURS_AGO, name: input.name });
  return { maker, order };
}

/**
 * An order, with a visit when asked. A visit is Dina Roy's unless it names someone else. A finished order has nothing
 * billed, so a new invoice can start from it.
 */
export function freshOrder(store: Store, input: FreshOrderInput) {
  const { maker, order } = newOrder(store, input, input.status ?? "CONFIRMED");
  if (order.status === "COMPLETED") order.balance = order.total;
  const visit = input.visit
    ? maker.visit(order, {
        status: input.visit.status ?? "SCHEDULED",
        startsAt: maker.at(input.visit.day ?? "today", input.visit.time),
        minutes: input.visit.minutes ?? 60,
        employee: named(store, "Employee", "fullName", input.visit.employee ?? "Dina Roy") as { id: string },
      })
    : null;
  return { id: order.id, number: String(order.number), visitId: visit?.id ?? null };
}

/** A finished order with an invoice of all its lines, and cash on it when asked. */
export function freshInvoice(store: Store, input: FreshInvoiceInput) {
  const { maker, order } = newOrder(store, input, "COMPLETED");
  const status = input.status ?? "OPEN";
  const total = amountOf(order.total);
  const paid = status === "PAID" ? total : BigInt(input.cash ?? 0);
  const invoice = maker.invoice(order, { status, numbered: status !== "DRAFT", balance: total - paid, dueInDays: input.dueInDays });
  order.balance = money(total - paid);
  for (const line of order.lines as MockRecord[]) line.isBilled = true;
  let paymentId: string | null = null;
  if (paid > BigInt(0)) {
    const payment = store.put({
      __typename: "Payment",
      id: newId(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: 1,
      customer: order.customer,
      method: "CASH",
      status: "SUCCEEDED",
      amount: money(paid),
      refunded: money(0),
      allocations: [{ __typename: "PaymentAllocation", invoice: ref("Invoice", invoice.id), amount: money(paid) }],
      order: null,
      unallocated: money(0),
      receivedOn: new Date().toISOString().slice(0, 10),
      reference: null,
      collectedBy: null,
    } as MockRecord);
    invoice.payments = [ref("Payment", payment.id)];
    paymentId = payment.id;
  }
  // The credit notes, refunds and credit of the customer (PILOT-F5), as after any change of money.
  settleBalances(store);
  return { id: invoice.id, number: invoice.number as string | null, orderId: order.id, orderNumber: String(order.number), paymentId };
}

/**
 * An unread notice of a new lead from the chat, about the lead of J. Stone, newer than every other. It carries the name
 * it is given, so the test finds it among the notices of the seed and of other tests.
 */
export function freshNotification(store: Store, input: { name: string }) {
  const lead = named(store, "Lead", "contactName", "J. Stone");
  const record = store.put(notice("lead_new", { type: "LEAD", id: lead.id, label: input.name }, { name: input.name }, 0));
  return { id: record.id };
}

/** The kinds of record that POST /mock/records makes, each with its function. */
export const FRESH_RECORDS = { order: freshOrder, invoice: freshInvoice, notification: freshNotification } as const;
export type FreshKind = keyof typeof FRESH_RECORDS;
