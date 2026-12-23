import { DEMO_RECORDS } from "@/modules/demo/records";
import type { MockRecord, Store } from "./store";

// The records that the tour of the demo opens (PILOT-F11), in the mock demo company: the server's script gives them
// fixed numbers and customers, so the mock gives the same ones to records of the examples.

/** The specialist of the demo, whose visits the phone tour shows. */
const SPECIALIST = "Dina Roy";
const ref = (type: string, id: string) => ({ __ref: type, id });
const idOf = (value: unknown) => (value as { id?: string } | null)?.id ?? null;

export type TourRecordIds = { order: string; quote: string; invoice: string; conversation: string; visit: string; customer: string };

/** A record of the type in one of the statuses, the first one in that order of statuses, that `fits`. */
function firstIn(store: Store, type: string, statuses: string[], fits: (record: MockRecord) => boolean = () => true): MockRecord {
  for (const status of statuses) {
    const found = store.all(type).find((record) => record.status === status && fits(record));
    if (found) return found;
  }
  throw new Error(`The mock demo company has no ${type} in ${statuses.join(", ")} for the tour.`);
}

/** Gives the tour its records: Maria Perez with her invoice, order and conversation, and the quote of Hill Cafe. */
export function addTourRecords(store: Store): TourRecordIds {
  const quote = firstIn(store, "Quote", ["PENDING_APPROVAL"]);
  quote.number = DEMO_RECORDS.quote.number;
  const hill = store.get("Customer", idOf(quote.customer)!)!;
  hill.displayName = DEMO_RECORDS.quote.customer;

  // Maria Perez is another customer than Hill Cafe: the one of an invoice that is partly paid, or else open.
  const invoice = firstIn(store, "Invoice", ["PARTIALLY_PAID", "OPEN"], (record) => idOf(record.customer) !== hill.id);
  invoice.number = DEMO_RECORDS.invoice.number;
  const maria = store.get("Customer", idOf(invoice.customer)!)!;
  maria.displayName = DEMO_RECORDS.invoice.customer;

  // The order of the tour is the one of the specialist's visit nearest to now, so the phone tour opens it from My visits.
  const order = tourVisit(store)?.order ?? firstIn(store, "SalesOrder", ["CONFIRMED", "IN_PROGRESS"]);
  order.number = DEMO_RECORDS.order.number;
  order.customer = ref("Customer", maria.id);

  const conversation = store.all("Conversation").find((record) => record.visitorName === DEMO_RECORDS.conversation.customer) ?? store.all("Conversation")[0];
  conversation.customer = ref("Customer", maria.id);

  const visit = store.all("Appointment").filter((record) => idOf(record.order) === order.id).sort((a, b) => String(a.startsAt).localeCompare(String(b.startsAt)))[0];
  return { order: order.id, quote: quote.id, invoice: invoice.id, conversation: conversation.id, visit: visit.id, customer: maria.id };
}

/** The visit of Dina Roy, the specialist of the demo, nearest to now, of an order that is confirmed or in progress. */
function tourVisit(store: Store): { visit: MockRecord; order: MockRecord } | null {
  const dina = store.all("Employee").find((record) => record.fullName === SPECIALIST);
  const now = Date.now();
  const visits = store
    .all("Appointment")
    .filter((record) => dina && ((record.assignees ?? []) as { id: string }[]).some((entry) => entry.id === dina.id) && idOf(record.order))
    .map((visit) => ({ visit, order: store.get("SalesOrder", idOf(visit.order)!)! }))
    .filter(({ order }) => ["CONFIRMED", "IN_PROGRESS"].includes(String(order.status)))
    .sort((a, b) => Math.abs(Date.parse(String(a.visit.startsAt)) - now) - Math.abs(Date.parse(String(b.visit.startsAt)) - now));
  return visits[0] ?? null;
}

/** The ids of the records of the tour, found by their numbers as demoRecordIds finds them on the server. */
export function tourRecordIds(store: Store): TourRecordIds | null {
  const byNumber = (type: string, number: string) => store.all(type).find((record) => record.number === number)?.id;
  const order = byNumber("SalesOrder", DEMO_RECORDS.order.number);
  const quote = byNumber("Quote", DEMO_RECORDS.quote.number);
  const invoice = byNumber("Invoice", DEMO_RECORDS.invoice.number);
  const maria = store.all("Customer").find((record) => record.displayName === DEMO_RECORDS.conversation.customer);
  const conversation = maria && store.all("Conversation").find((record) => idOf(record.customer) === maria.id)?.id;
  const visit = order && store.all("Appointment").filter((record) => idOf(record.order) === order).sort((a, b) => String(a.startsAt).localeCompare(String(b.startsAt)))[0]?.id;
  return order && quote && invoice && conversation && visit && maria ? { order, quote, invoice, conversation, visit, customer: maria.id } : null;
}
