import type { GraphQLFieldResolver } from "graphql";
import { calculatePrice } from "@/modules/catalog/pricing";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { AppError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { CANCELLATION_SETTING, cancellationRule, DEFAULT_CANCELLATION, type CancellationRule } from "@/modules/company/settings";
import { MOCK_NOW } from "./fixtures";
import { winLead, type MockActor } from "./leads";
import { settingsOf } from "./setup";
import type { MockRecord, Store } from "./store";
import { HOUR_MS, MINUTE_MS } from "@/platform/time/units";
import { t } from "@/ui/messages";

// The orders and visits of alpha for MVP-F6, one order in each state the pages show, and the mock of the order
// operations. It keeps the rules of MVP-B6 and MVP-B7 that the pages show: an order is confirmed only with a held visit,
// cancelling cancels the open visits and is refused while a visit is running, holds last 10 minutes, and a time that is
// taken answers `time_taken`.

type Args = Record<string, unknown>;

/** Longest name of a job, as ORDER_NAME_MAX of src/modules/orders/commands.ts, which the mock does not load. */
const ORDER_NAME_MAX = 200;
/** Longest comment of a hold, as REASON_MAX in src/modules/orders/commands.ts. */
const REASON_MAX = 2000;
/** Visits whose work has started, as STARTED_VISITS in src/modules/orders/workflow.ts: a release goes back to in progress. */
const STARTED_VISITS = ["IN_PROGRESS", "COMPLETED", "INCOMPLETE"];
/** Visits that still take place, as COMING_VISITS in src/modules/orders/cancel.ts: the next of them decides what is late. */
const COMING_VISITS = ["HELD", "SCHEDULED", "EN_ROUTE", "ARRIVED"];

type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

export interface OrderDeps {
  storeOf: (tenantId: string) => Store;
  connection: (typename: string, records: MockRecord[], args: Args) => unknown;
  actorOf: (context: GraphQLContext) => MockActor;
  ownOnly: (context: GraphQLContext, permission: string) => boolean;
  /** The locations the person is limited to, or null for every location (#182). */
  locationIdsOf?: (context: GraphQLContext) => readonly string[] | null;
  /**
   * Whether an employee is in the person's range of schedule.read and can work at a location, as `employeesInRange`
   * on the server: their own employee for "own", and those of the location for a member limited to locations.
   */
  employeeInRange?: (context: GraphQLContext, employee: MockRecord, locationId: string) => boolean;
}

/** A held time is kept this long. See "Values" in docs/milestones/README.md. */
export const HOLD_MINUTES = 10;
/** The example hold of order SO-2 in the mock: long enough for a whole e2e run against one mock server. */
const SEEDED_HOLD_MINUTES = 120;
/** Free times are offered in steps of this many minutes, at most this many in one answer. */
const SLOT_STEP_MINUTES = 15;
const SLOT_LIMIT = 50;
/** The tax rate of alpha today: 8.875 %, as in its tax rates. */
const ALPHA_RATE = "0.08875";
/** A small picture for the example photo of the mock. */
const PHOTO_URL = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="160" height="120" fill="#cbd5e1"/><path d="M20 100 L70 40 L110 80 L130 60 L150 100 Z" fill="#64748b"/></svg>')}`;

/** Visits that still need their employee. */
export const OPEN_VISITS = ["HELD", "SCHEDULED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"];

const ref = (type: string, id: string) => ({ __ref: type, id });
const idOf = (value: unknown) => (value as { id?: string } | null)?.id ?? null;
const money = (amount: bigint | number) => ({ __typename: "Money", amount: String(amount), currency: "USD" });
const nowIso = () => new Date().toISOString();
const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });

interface Service {
  id: string;
  name: string;
  durationMinutes: number;
  basePrice: { amount: string };
}

/** Lines of services in the shape of OrderLine, with their totals at the rate of alpha. */
export function linesOf(services: { service: Service; quantity?: string; discount?: number }[]) {
  const priced = calculatePrice(services.map((entry) => ({ quantity: entry.quantity ?? "1", unitPrice: BigInt(entry.service.basePrice.amount), discount: BigInt(entry.discount ?? 0), taxRate: ALPHA_RATE })));
  return {
    lines: services.map((entry, index) => ({
      __typename: "OrderLine",
      id: newId(),
      catalogItem: ref("CatalogItem", entry.service.id),
      description: entry.service.name,
      quantity: entry.quantity ?? "1",
      fulfilledQuantity: "0",
      unitPrice: money(BigInt(entry.service.basePrice.amount)),
      discount: entry.discount ? money(entry.discount) : null,
      taxRate: ALPHA_RATE,
      total: money(priced.lines[index].total),
      fulfilment: "APPOINTMENT",
      isBilled: false,
    })),
    total: priced.total,
  };
}

export interface OrderFields {
  customer: MockRecord;
  status: string;
  lines: Service[];
  hoursAgo: number;
  expiresAt?: string | null;
  cancelReason?: string;
  name?: string;
  at?: { id: string };
}

export interface VisitFields {
  status: string;
  startsAt: Date;
  minutes: number;
  employee: { id: string };
  others?: { id: string }[];
  holdMinutes?: number;
}

/**
 * Makes orders, their visits and invoices in the shape of the API, and gives each to `add`. The seed of alpha uses it,
 * and so do the records that an e2e test makes for itself (src/mocks/fresh.ts).
 */
export function orderMaker(env: { location: { id: string }; now: number; add: (record: MockRecord) => void; orderNumber: () => string; invoiceNumber: () => string }) {
  const { location, now, add } = env;
  const order = (fields: OrderFields) => {
    const priced = linesOf(fields.lines.map((service) => ({ service })));
    const record = {
      __typename: "SalesOrder",
      id: newId(),
      createdAt: new Date(now - fields.hoursAgo * HOUR_MS).toISOString(),
      updatedAt: new Date(now - fields.hoursAgo * HOUR_MS).toISOString(),
      // Not a field of the API: the list filters on it, as the server does (PILOT-F7.D24).
      completedAt: ["COMPLETED", "CLOSED"].includes(fields.status) ? new Date(now - fields.hoursAgo * HOUR_MS).toISOString() : null,
      version: 1,
      number: env.orderNumber(),
      name: fields.name ?? null,
      status: fields.status,
      customer: ref("Customer", fields.customer.id),
      location: ref("Location", (fields.at ?? location).id),
      address: (fields.customer.addresses as unknown[])[0] ?? null,
      lead: null,
      source: null,
      lines: priced.lines,
      holdReason: null,
      cancelReason: fields.cancelReason ?? null,
      expiresAt: fields.expiresAt ?? null,
      requestedFrom: null,
      requestedTo: null,
      total: money(priced.total),
      balance: money(["COMPLETED", "CLOSED"].includes(fields.status) ? 0 : priced.total),
      appointments: [] as unknown[],
      invoices: [] as unknown[],
      payments: [] as unknown[],
      custom: {},
      createdById: null,
    } as MockRecord;
    add(record);
    return record;
  };
  const visit = (owner: MockRecord, fields: VisitFields) => {
    const record = {
      __typename: "Appointment",
      id: newId(),
      createdAt: owner.createdAt,
      updatedAt: owner.updatedAt,
      version: 1,
      order: ref("SalesOrder", owner.id),
      kind: "ON_SITE",
      status: fields.status,
      startsAt: fields.startsAt.toISOString(),
      endsAt: new Date(fields.startsAt.getTime() + fields.minutes * MINUTE_MS).toISOString(),
      holdExpiresAt: fields.holdMinutes ? new Date(now + fields.holdMinutes * MINUTE_MS).toISOString() : null,
      address: owner.address,
      location: owner.location,
      assignees: [fields.employee, ...(fields.others ?? [])].map((employee) => ref("Employee", employee.id)),
      followUpOf: null,
    } as MockRecord;
    add(record);
    (owner.appointments as unknown[]).push(ref("Appointment", record.id));
    return record;
  };
  /** An invoice of all lines of the order. A numbered one is issued when the order was made. */
  const invoice = (owner: MockRecord, fields: { status: string; numbered: boolean; balance: bigint; dueInDays?: number }) => {
    const record = {
      __typename: "Invoice",
      id: newId(),
      createdAt: owner.createdAt,
      updatedAt: owner.createdAt,
      version: 1,
      number: fields.numbered ? env.invoiceNumber() : null,
      kind: "FINAL",
      status: fields.status,
      isOverdue: false,
      customer: owner.customer,
      order: ref("SalesOrder", owner.id),
      lines: invoiceLinesOf(owner),
      total: owner.total,
      balance: money(fields.balance),
      payments: [],
      issuedAt: fields.numbered ? owner.createdAt : null,
      dueAt: fields.numbered ? new Date(now + (fields.dueInDays ?? 10) * 24 * HOUR_MS).toISOString() : null,
      pdf: null,
      sentTo: null,
      sentAt: null,
    } as MockRecord;
    add(record);
    (owner.invoices as unknown[]).push(ref("Invoice", record.id));
    return record;
  };
  return { order, visit, invoice };
}

/**
 * The orders, visits, invoices, payments and files of alpha: one order in each state that the order pages show, with
 * visits today and tomorrow in the time zone of the location.
 */
const DAYS_PER_WEEK = 7;
const SATURDAY = 6;
const SUNDAY = 0;

/** Days from a date to the next Monday to Friday, when alpha is open all day. */
export function nextWeekday(today: string): number {
  for (let offset = 1; offset <= DAYS_PER_WEEK; offset++) {
    const weekday = new Date(Date.parse(`${today}T12:00:00Z`) + offset * 24 * HOUR_MS).getUTCDay();
    if (weekday !== SATURDAY && weekday !== SUNDAY) return offset;
  }
  return 1;
}

/** The first day of the busy day of the calendar: four weeks ahead, then the next weekday. */
export const BUSY_DAY_WEEKS = 4;
/** Employees and visits of each on the busy day: the size that MVP-F7 must show without delay. */
const BUSY_EMPLOYEES = 20;
const BUSY_VISITS_EACH = 10;
const BUSY_START_HOUR = 8;
/** Each visit of the busy day leaves a gap before the next one starts on the hour. */
const BUSY_VISIT_MINUTES = 45;

/** The date of the busy day. */
export function busyDate(today: string): string {
  const base = new Date(Date.parse(`${today}T12:00:00Z`) + BUSY_DAY_WEEKS * DAYS_PER_WEEK * 24 * HOUR_MS).toISOString().slice(0, 10);
  return new Date(Date.parse(`${base}T12:00:00Z`) + nextWeekday(base) * 24 * HOUR_MS).toISOString().slice(0, 10);
}

/**
 * 200 visits without an order on one day, ten for each of the first 20 employees by name, for "Done when" 2 of MVP-F7.
 * They have no order, so no list of orders or customers shows them.
 */
function busyDay(employees: { id: string; fullName: string }[], location: { id: string; timeZone: string }, today: string): MockRecord[] {
  const date = busyDate(today);
  const first = [...employees].sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id)).slice(0, BUSY_EMPLOYEES);
  return first.flatMap((employee) =>
    Array.from({ length: BUSY_VISITS_EACH }, (_, index) => {
      const startsAt = zonedToUtcOrThrow(date, `${String(BUSY_START_HOUR + index).padStart(2, "0")}:00`, location.timeZone);
      return {
        __typename: "Appointment",
        id: newId(),
        createdAt: MOCK_NOW,
        updatedAt: MOCK_NOW,
        version: 1,
        order: null,
        kind: "ON_PREMISES",
        status: "SCHEDULED",
        startsAt: startsAt.toISOString(),
        endsAt: new Date(startsAt.getTime() + BUSY_VISIT_MINUTES * MINUTE_MS).toISOString(),
        holdExpiresAt: null,
        address: null,
        location: ref("Location", location.id),
        assignees: [ref("Employee", employee.id)],
        followUpOf: null,
      } as MockRecord;
    }),
  );
}

export function alphaOrders(input: { customers: MockRecord[]; services: Service[]; employees: { id: string; fullName: string }[]; location: { id: string; timeZone: string }; south?: { id: string } }) {
  const { customers, services, location } = input;
  const zone = location.timeZone;
  const today = dateInZone(new Date(), zone);
  const day = (offset: number) => new Date(Date.parse(`${today}T12:00:00Z`) + offset * 24 * HOUR_MS).toISOString().slice(0, 10);
  const at = (offset: number, time: string) => zonedToUtcOrThrow(day(offset), time, zone);
  const now = Date.now();
  const [ac, camera, drain] = [0, 1, 2].map((index) => services[index]);
  const dina = input.employees.find((employee) => employee.fullName === "Dina Roy")!;
  const lee = input.employees.find((employee) => employee.fullName === "Lee Chan")!;
  const orders: MockRecord[] = [];
  const visits: MockRecord[] = [];
  const invoices: MockRecord[] = [];
  const payments: MockRecord[] = [];
  const attachments: MockRecord[] = [];
  let number = 0;

  const add = (record: MockRecord) => ({ SalesOrder: orders, Appointment: visits, Invoice: invoices, Payment: payments })[record.__typename as "SalesOrder"].push(record);
  const { order, visit, invoice: invoiceOf } = orderMaker({ location, now, add, orderNumber: () => `SO-${++number}`, invoiceNumber: () => `INV-${invoices.length + 1}` });
  const [jane, rachel, kim] = customers;

  order({ customer: jane, status: "REQUESTED", lines: [drain], hoursAgo: 18, expiresAt: new Date(now + 30 * HOUR_MS).toISOString() });
  const held = order({ customer: rachel, status: "REQUESTED", lines: [camera], hoursAgo: 1, expiresAt: new Date(now + 47 * HOUR_MS).toISOString() });
  // The example hold of SO-2 counts from the start of the mock, and the whole e2e run needs it (main went red when it
  // ended after 8 minutes, CI run 50657882368). New holds last HOLD_MINUTES as on the server.
  visit(held, { status: "HELD", startsAt: at(1, "11:00"), minutes: 30, employee: lee, holdMinutes: SEEDED_HOLD_MINUTES });
  const confirmed = order({ customer: kim, status: "CONFIRMED", lines: [ac], hoursAgo: 30, name: "Upstairs AC tune-up" });
  visit(confirmed, { status: "SCHEDULED", startsAt: at(1, "10:00"), minutes: 120, employee: dina });
  const today1330 = order({ customer: jane, status: "CONFIRMED", lines: [camera, drain], hoursAgo: 50 });
  visit(today1330, { status: "SCHEDULED", startsAt: at(0, "13:30"), minutes: 120, employee: dina });
  const needsVisit = order({ customer: rachel, status: "CONFIRMED", lines: [drain], hoursAgo: 70 });
  visit(needsVisit, { status: "CANCELLED", startsAt: at(-1, "15:00"), minutes: 90, employee: lee });
  const running = order({ customer: rachel, status: "IN_PROGRESS", lines: [ac], hoursAgo: 26 });
  visit(running, { status: "IN_PROGRESS", startsAt: at(0, "09:00"), minutes: 120, employee: lee });
  const returning = order({ customer: kim, status: "IN_PROGRESS", lines: [drain, camera], hoursAgo: 80 });
  visit(returning, { status: "INCOMPLETE", startsAt: at(-1, "09:00"), minutes: 120, employee: dina });
  const done = order({ customer: jane, status: "COMPLETED", lines: [ac], hoursAgo: 100, name: "Basement AC repair" });
  visit(done, { status: "COMPLETED", startsAt: at(-2, "10:00"), minutes: 120, employee: dina });
  // On the way, arrived, and a customer who was not there: visits of today in their other states.
  const onTheWay = order({ customer: kim, status: "CONFIRMED", lines: [camera], hoursAgo: 40 });
  visit(onTheWay, { status: "EN_ROUTE", startsAt: at(0, "11:30"), minutes: 30, employee: dina });
  const arrived = order({ customer: jane, status: "CONFIRMED", lines: [camera], hoursAgo: 42 });
  visit(arrived, { status: "ARRIVED", startsAt: at(0, "08:30"), minutes: 30, employee: lee });
  const absent = order({ customer: kim, status: "CONFIRMED", lines: [drain], hoursAgo: 60 });
  visit(absent, { status: "NO_SHOW", startsAt: at(-1, "16:00"), minutes: 90, employee: dina });
  const cancelled = order({ customer: rachel, status: "CANCELLED", lines: [camera], hoursAgo: 120, cancelReason: "The customer moved away." });
  const closed = order({ customer: kim, status: "CLOSED", lines: [drain], hoursAgo: 200 });
  visit(closed, { status: "COMPLETED", startsAt: at(-6, "14:00"), minutes: 90, employee: lee });

  // Visits of the next weekday for the calendar (MVP-F7), with employees no other example uses: one visit of two people.
  const weekday = nextWeekday(today);
  const person = (name: string) => input.employees.find((employee) => employee.fullName === name)!;
  const [adams, baker, cruz] = ["Alex Adams", "Alex Baker", "Alex Cruz"].map(person);
  visit(order({ customer: jane, status: "CONFIRMED", lines: [drain], hoursAgo: 20 }), { status: "SCHEDULED", startsAt: at(weekday, "09:00"), minutes: 90, employee: adams });
  visit(order({ customer: rachel, status: "CONFIRMED", lines: [camera], hoursAgo: 21 }), { status: "SCHEDULED", startsAt: at(weekday, "13:00"), minutes: 60, employee: adams, others: [cruz] });
  visit(order({ customer: kim, status: "CONFIRMED", lines: [ac], hoursAgo: 22 }), { status: "SCHEDULED", startsAt: at(weekday, "10:00"), minutes: 120, employee: baker });
  visit(order({ customer: jane, status: "CONFIRMED", lines: [camera], hoursAgo: 23 }), { status: "SCHEDULED", startsAt: at(weekday, "14:00"), minutes: 30, employee: baker });
  // For dragging: Blair Adams, Blair Baker and Blair Cruz on the same weekday.
  const [blairAdams, blairBaker, blairCruz] = ["Blair Adams", "Blair Baker", "Blair Cruz"].map(person);
  visit(order({ customer: kim, status: "CONFIRMED", lines: [camera], hoursAgo: 24 }), { status: "SCHEDULED", startsAt: at(weekday, "09:00"), minutes: 60, employee: blairAdams });
  visit(order({ customer: jane, status: "CONFIRMED", lines: [drain], hoursAgo: 25 }), { status: "SCHEDULED", startsAt: at(weekday, "11:00"), minutes: 60, employee: blairAdams });
  visit(order({ customer: rachel, status: "CONFIRMED", lines: [camera], hoursAgo: 26 }), { status: "SCHEDULED", startsAt: at(weekday, "13:00"), minutes: 60, employee: blairBaker });
  visit(order({ customer: jane, status: "CONFIRMED", lines: [camera], hoursAgo: 27 }), { status: "SCHEDULED", startsAt: at(weekday, "15:00"), minutes: 30, employee: blairCruz });
  // For live changes: a visit of Casey Baker that only the test of two browsers moves.
  visit(order({ customer: kim, status: "CONFIRMED", lines: [camera], hoursAgo: 28 }), { status: "SCHEDULED", startsAt: at(weekday, "09:00"), minutes: 30, employee: person("Casey Baker") });
  // For a toast over the open panel (#284): a visit of Casey Cruz that only that test moves.
  visit(order({ customer: rachel, status: "CONFIRMED", lines: [camera], hoursAgo: 29 }), { status: "SCHEDULED", startsAt: at(weekday, "09:00"), minutes: 30, employee: person("Casey Cruz") });
  // An order on hold for parts (PILOT-B6.6, #450): the hold cancelled its visit, and it waits to be released.
  const onHold = order({ customer: kim, status: "ON_HOLD", lines: [ac], hoursAgo: 90, name: "Attic AC, waiting for a part" });
  onHold.holdReason = "PARTS";
  visit(onHold, { status: "CANCELLED", startsAt: at(2, "09:00"), minutes: 120, employee: lee });
  visits.push(...busyDay(input.employees, location, today));

  // The finished order: an open invoice, a deposit taken before it, and photos from the phone.
  const deposit = { __typename: "Payment", id: newId(), createdAt: done.createdAt, updatedAt: done.createdAt, version: 1, customer: done.customer, method: "CARD", status: "SUCCEEDED", amount: money(5000), refunded: money(0), allocations: [], order: ref("SalesOrder", done.id), unallocated: money(5000), receivedOn: String(done.createdAt).slice(0, 10), reference: null, collectedBy: null } as MockRecord;
  payments.push(deposit);
  (done.payments as unknown[]).push(ref("Payment", deposit.id));
  const invoice = {
    __typename: "Invoice",
    id: newId(),
    createdAt: done.createdAt,
    updatedAt: done.createdAt,
    version: 1,
    number: "INV-1",
    kind: "FINAL",
    status: "PARTIALLY_PAID",
    isOverdue: false,
    customer: done.customer,
    order: ref("SalesOrder", done.id),
    lines: invoiceLinesOf(done),
    total: done.total,
    balance: money(BigInt((done.total as { amount: string }).amount) - BigInt(5000)),
    payments: [],
    issuedAt: done.createdAt,
    dueAt: new Date(now + 10 * 24 * HOUR_MS).toISOString(),
    pdf: null,
    sentTo: null,
    sentAt: null,
  } as MockRecord;
  invoices.push(invoice);
  (done.invoices as unknown[]).push(ref("Invoice", invoice.id));
  done.balance = invoice.balance;
  // The deposit went on the invoice when it was issued.
  Object.assign(deposit, { allocations: [{ __typename: "PaymentAllocation", invoice: ref("Invoice", invoice.id), amount: money(5000) }], unallocated: money(0) });
  invoice.payments = [ref("Payment", deposit.id)];
  // The mock has no file store: the links carry small files themselves, a picture and some bytes of a HEIC.
  for (const [name, mimeType, url] of [
    ["kitchen-sink.jpg", "image/jpeg", PHOTO_URL],
    ["water-heater.heic", "image/heic", "data:image/heic;base64,AAAAGGZ0eXBoZWljAAAAAG1pZjFoZWlj"],
  ]) {
    const file = { __typename: "File", id: newId(), createdAt: done.createdAt, updatedAt: done.createdAt, version: 1, name, mimeType, size: "245000", scanState: "CLEAN", downloadUrl: url };
    attachments.push({
      __typename: "Attachment",
      id: newId(),
      createdAt: done.createdAt,
      updatedAt: done.createdAt,
      version: 1,
      file,
      subject: { __typename: "Subject", type: "SALES_ORDER", id: done.id, label: done.number },
      visibility: "INTERNAL",
      addedBy: { __typename: "Actor", type: "MEMBER", id: null, name: "Dina Roy" },
    } as MockRecord);
  }
  // An invoice and a payment in each of their other states, on the closed and the cancelled order.
  const extraInvoice = (owner: MockRecord, status: string, numbered: boolean, balance: bigint, dueInDays = 10) => invoiceOf(owner, { status, numbered, balance, dueInDays });
  extraInvoice(closed, "PAID", true, BigInt(0));
  extraInvoice(closed, "VOID", true, BigInt(0));
  extraInvoice(running, "DRAFT", false, BigInt((running.total as { amount: string }).amount));
  const half = BigInt((returning.total as { amount: string }).amount) / BigInt(2);
  const partly = extraInvoice(returning, "PARTIALLY_PAID", true, BigInt((returning.total as { amount: string }).amount) - half);
  // Cash on the partly paid invoice, which the office can take back.
  const cash = { ...deposit, id: newId(), method: "CASH", customer: returning.customer, order: null, amount: money(half), unallocated: money(0), allocations: [{ __typename: "PaymentAllocation", invoice: ref("Invoice", partly.id), amount: money(half) }] } as MockRecord;
  payments.push(cash);
  partly.payments = [ref("Payment", cash.id)];
  for (const [owner, status] of [
    [returning, "PENDING"],
    [cancelled, "FAILED"],
  ] as const) {
    const record = { ...deposit, id: newId(), status, customer: owner.customer, order: ref("SalesOrder", owner.id) } as MockRecord;
    payments.push(record);
    (owner.payments as unknown[]).push(ref("Payment", record.id));
  }
  // For the page of a specialist (MVP-F8): visits of Dina Roy that only its tests report, give away or add to. The one
  // with an absent customer starts just after midnight, so it has begun whenever the tests run; the one that the office
  // gives away is on the next weekday, inside the opening hours on any day.
  for (const [customer, line, day, time] of [
    [jane, drain, 0, "15:00"],
    [rachel, camera, 0, "00:05"],
    [kim, ac, weekday, "16:00"],
    [kim, camera, 0, "17:00"],
    [jane, ac, 0, "09:30"],
    [rachel, drain, weekday, "17:00"],
    [kim, drain, 0, "00:10"],
    [rachel, ac, 0, "11:30"],
  ] as const) {
    visit(order({ customer, status: "CONFIRMED", lines: [line], hoursAgo: 12 }), { status: "SCHEDULED", startsAt: at(day, time), minutes: 60, employee: dina });
  }
  // For the invoice pages (MVP-F9): an open invoice past its due date, and a finished order with nothing billed yet.
  const late = order({ customer: kim, status: "COMPLETED", lines: [ac], hoursAgo: 500 });
  late.balance = late.total;
  extraInvoice(late, "OPEN", true, BigInt((late.total as { amount: string }).amount), -5);
  // Another open invoice of Kim Moss, so a payment of hers can be spread over more than one.
  const second = order({ customer: kim, status: "COMPLETED", lines: [camera], hoursAgo: 300 });
  second.balance = second.total;
  extraInvoice(second, "OPEN", true, BigInt((second.total as { amount: string }).amount), 20);
  const unbilled = order({ customer: rachel, status: "COMPLETED", lines: [camera], hoursAgo: 30 });
  unbilled.balance = unbilled.total;
  // For the page of a specialist (#238): a visit of Dina Roy on the next weekday that only its test starts, a day early.
  visit(order({ customer: kim, status: "CONFIRMED", lines: [camera], hoursAgo: 12 }), { status: "SCHEDULED", startsAt: at(weekday, "15:00"), minutes: 60, employee: dina });
  // For a member limited to locations (#182): the only order of the location South, a visit of Casey Diaz on the next
  // weekday. Last, so the numbers of the other orders stay.
  if (input.south) {
    visit(order({ customer: rachel, status: "CONFIRMED", lines: [drain], hoursAgo: 11, at: input.south }), { status: "SCHEDULED", startsAt: at(weekday, "10:00"), minutes: 90, employee: person("Casey Diaz") });
  }
  // For the walk on a phone (e2e/phone-flows.spec.ts): a visit of Dina Roy today that only that walk reports. After the
  // others, so their numbers stay.
  visit(order({ customer: rachel, status: "CONFIRMED", lines: [drain], hoursAgo: 12 }), { status: "SCHEDULED", startsAt: at(0, "13:30"), minutes: 60, employee: dina });
  // For the late fee (PILOT-F8.6, e2e/booking.spec.ts): two orders of Drew Baker that only that test cancels, one with a
  // visit on the next weekday and one in two weeks. After the others, so their numbers stay.
  visit(order({ customer: jane, status: "CONFIRMED", lines: [drain], hoursAgo: 12 }), { status: "SCHEDULED", startsAt: at(weekday, "16:00"), minutes: 60, employee: person("Drew Baker") });
  visit(order({ customer: kim, status: "CONFIRMED", lines: [camera], hoursAgo: 12 }), { status: "SCHEDULED", startsAt: at(14, "10:00"), minutes: 60, employee: person("Drew Baker") });
  // Lines on an invoice that is not void are billed.
  const billed = new Set(invoices.filter((entry) => entry.status !== "VOID").flatMap((entry) => (entry.lines as { orderLineId: string }[]).map((line) => line.orderLineId)));
  for (const owner of orders) for (const line of owner.lines as MockRecord[]) line.isBilled = billed.has(line.id);
  return { SalesOrder: orders, Appointment: visits, Invoice: invoices, Payment: payments, Attachment: attachments };
}

/** The lines of an order as the lines of its invoice, each naming its order line. */
function invoiceLinesOf(owner: MockRecord) {
  return (owner.lines as MockRecord[]).map((line) => ({
    __typename: "DocumentLine",
    id: newId(),
    orderLineId: line.id,
    catalogItem: line.catalogItem,
    description: line.description,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    discount: line.discount,
    taxRate: line.taxRate,
    total: line.total,
  }));
}

export function orderResolvers(deps: OrderDeps) {
  /** False for an order at a location out of the person's reach. */
  const atLocation = (context: GraphQLContext, order: MockRecord) => {
    const locationIds = deps.locationIdsOf?.(context) ?? null;
    return locationIds === null || locationIds.includes(idOf(order.location) ?? "");
  };
  const visitsOf = (store: Store, order: MockRecord) => (order.appointments as { id: string }[]).map((entry) => store.get("Appointment", entry.id)).filter((visit): visit is MockRecord => visit !== null);

  /** Holds whose 10 minutes are over count as cancelled. */
  function expireHolds(store: Store) {
    const now = Date.now();
    for (const visit of store.all("Appointment")) {
      if (visit.status === "HELD" && typeof visit.holdExpiresAt === "string" && Date.parse(visit.holdExpiresAt) <= now) Object.assign(visit, { status: "CANCELLED" });
    }
  }

  function load(context: GraphQLContext, args: Args, permission: string) {
    const session = allowed(context, permission);
    const store = deps.storeOf(session.tenantId);
    expireHolds(store);
    const order = store.get("SalesOrder", String(args.id));
    if (!order) return { refusal: { salesOrder: null, errors: [error("NOT_FOUND", null, "No order has this id.", ["id"])] } };
    if (typeof args.version === "number" && args.version !== order.version) {
      return { refusal: { salesOrder: order, errors: [error("CONFLICT", "version_old", "The order was changed in the meantime.")] } };
    }
    return { store, order };
  }

  const bump = (record: MockRecord, fields: Record<string, unknown>) => Object.assign(record, fields, { version: Number(record.version) + 1, updatedAt: nowIso() });

  /** Cancels an order with its open visits, unless a visit is running. */
  /** The rule for late cancelling of the company, or the start value, as cancellationRuleOf in src/modules/orders/cancel.ts. */
  function ruleOf(store: Store): CancellationRule {
    const parsed = cancellationRule.safeParse(settingsOf(store).get(CANCELLATION_SETTING));
    return parsed.success ? parsed.data : DEFAULT_CANCELLATION;
  }

  /** Whether cancelling now is late: less than freeHours before the next coming visit, as cancellationNow on the server. */
  function lateNow(store: Store, order: MockRecord): { rule: CancellationRule; late: boolean } {
    const rule = ruleOf(store);
    const starts = visitsOf(store, order)
      .filter((visit) => COMING_VISITS.includes(String(visit.status)))
      .map((visit) => Date.parse(String(visit.startsAt)))
      .sort((a, b) => a - b);
    return { rule, late: starts.length > 0 && Date.now() >= starts[0] - rule.freeHours * HOUR_MS };
  }

  /** The draft invoice of the late fee, without a link to the order, as chargeLateFee on the server. */
  function chargeFee(store: Store, order: MockRecord, fee: number) {
    const now = nowIso();
    const line = { __typename: "DocumentLine", id: newId(), orderLineId: null, catalogItem: null, description: t("orders.cancellation.feeLine", { number: String(order.number) }), quantity: "1", unitPrice: money(fee), discount: null, taxRate: "0", total: money(fee) };
    store.put({
      __typename: "Invoice",
      id: newId(),
      createdAt: now,
      updatedAt: now,
      version: 1,
      number: null,
      kind: "STANDALONE",
      status: "DRAFT",
      isOverdue: false,
      customer: order.customer,
      order: null,
      lines: [line],
      total: money(fee),
      balance: money(fee),
      payments: [],
      issuedAt: null,
      dueAt: null,
      pdf: null,
      sentTo: null,
      sentAt: null,
      sendFailedAt: null,
      paymentUrl: null,
    });
  }

  function cancel(store: Store, order: MockRecord, reason: string | null) {
    const visits = visitsOf(store, order);
    if (visits.some((visit) => visit.status === "IN_PROGRESS")) {
      return { salesOrder: order, errors: [error("GUARD_FAILED", "visit_running", "A visit of this order has started and is not finished.")] };
    }
    for (const visit of visits) if (OPEN_VISITS.includes(String(visit.status))) bump(visit, { status: "CANCELLED", holdExpiresAt: null });
    bump(order, { status: "CANCELLED", cancelReason: reason, expiresAt: null });
    return { salesOrder: order, errors: [] };
  }

  function overlaps(store: Store, employeeId: string, startsAt: number, endsAt: number, exceptId: string | null) {
    return store
      .all("Appointment")
      .some(
        (visit) =>
          visit.id !== exceptId &&
          OPEN_VISITS.includes(String(visit.status)) &&
          (visit.assignees as { id: string }[]).some((employee) => employee.id === employeeId) &&
          Date.parse(String(visit.startsAt)) < endsAt &&
          startsAt < Date.parse(String(visit.endsAt)),
      );
  }

  /** The employees who do the work in the mock: those with a trade. */
  const workers = (store: Store) => store.all("Employee").filter((employee) => ["Plumber", "Electrician"].includes(String(employee.position))).slice(0, 4);

  const Query: Record<string, Resolver> = {
    pricing: (_parent, args, context) => {
      const session = allowed(context, "catalog.read");
      const store = deps.storeOf(session.tenantId);
      const result = priceInput(store, true, (args.input as { lines: Parameters<typeof priceInput>[2] }).lines);
      if (!result.priced) throw new AppError("VALIDATION", result.errors.map((entry) => entry.message).join(" "));
      return {
        __typename: "PricingResult",
        lines: result.lines.map((line) => ({ ...line, __typename: "DocumentLine" })),
        subtotal: money(result.priced.subtotal),
        discount: money(result.priced.discount),
        tax: money(result.priced.tax),
        total: money(result.priced.total),
      };
    },
    orders: (_parent, args, context) => {
      const session = allowed(context, "order.read");
      const store = deps.storeOf(session.tenantId);
      expireHolds(store);
      const filter = (args.filter ?? {}) as { status?: string[] | null; customerId?: string | null; locationId?: string | null; period?: { from: Date | string; to: Date | string } | null; needsVisit?: boolean | null; unbilled?: boolean | null; completedIn?: { from: Date | string; to: Date | string } | null; search?: string | null };
      const period = filter.period ? { from: new Date(filter.period.from).getTime(), to: new Date(filter.period.to).getTime() } : null;
      const completedIn = filter.completedIn ? { from: new Date(filter.completedIn.from).getTime(), to: new Date(filter.completedIn.to).getTime() } : null;
      const search = (filter.search ?? "").trim().toLowerCase();
      const own = deps.ownOnly(context, "order.read") ? deps.actorOf(context).id : null;
      const rows = store
        .all("SalesOrder")
        .filter((order) => !own || order.createdById === own)
        // As `ordersInRange` on the server: a member limited to locations sees only the orders there.
        .filter((order) => atLocation(context, order))
        .filter((order) => !filter.status?.length || filter.status.includes(String(order.status)))
        .filter((order) => !filter.customerId || idOf(order.customer) === filter.customerId)
        .filter((order) => !filter.locationId || idOf(order.location) === filter.locationId)
        // Orders with a visit in the period, as the server finds them (#164).
        .filter((order) => !period || visitsOf(store, order).some((visit) => Date.parse(String(visit.startsAt)) < period.to && Date.parse(String(visit.endsAt)) > period.from))
        // Orders completed in the period (PILOT-F7.D24).
        .filter((order) => !completedIn || (order.completedAt != null && Date.parse(String(order.completedAt)) >= completedIn.from && Date.parse(String(order.completedAt)) < completedIn.to))
        // Completed orders with a line on no invoice (MVP-B8).
        .filter((order) => !filter.unbilled || (order.status === "COMPLETED" && ((order.lines ?? []) as { isBilled?: boolean }[]).some((line) => !line.isBilled)))
        .filter((order) => !filter.needsVisit || (["CONFIRMED", "IN_PROGRESS"].includes(String(order.status)) && !visitsOf(store, order).some((visit) => OPEN_VISITS.includes(String(visit.status)))))
        .filter((order) => {
          if (!search) return true;
          const customer = store.get("Customer", idOf(order.customer) ?? "");
          return [order.number, order.name, customer?.displayName].some((text) => String(text ?? "").toLowerCase().includes(search));
        })
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.id.localeCompare(a.id));
      return deps.connection("SalesOrderConnection", rows, args);
    },
    order: (_parent, args, context) => {
      const session = allowed(context, "order.read");
      const store = deps.storeOf(session.tenantId);
      expireHolds(store);
      const order = store.get("SalesOrder", String(args.id));
      return order && atLocation(context, order) ? order : null;
    },
    attachments: (_parent, args, context) => {
      const session = allowed(context, "file.read");
      const subject = args.subject as { type: string; id: string };
      const rows = deps
        .storeOf(session.tenantId)
        .all("Attachment")
        .filter((attachment) => {
          const about = attachment.subject as { type: string; id: string };
          return about.type === subject.type && about.id === subject.id;
        });
      return deps.connection("AttachmentConnection", rows, args);
    },
    slots: (_parent, args, context) => {
      const session = allowed(context, "schedule.read");
      const store = deps.storeOf(session.tenantId);
      expireHolds(store);
      const search = args.search as { catalogItemIds: string[]; locationId?: string | null; employeeId?: string | null; appointmentId?: string | null; period: { from: Date | string; to: Date | string }; durationMinutes?: number | null };
      const items = search.catalogItemIds.map((id) => store.get("CatalogItem", id)).filter((item): item is MockRecord => item !== null);
      const minutes = search.durationMinutes ?? items.reduce((sum, item) => sum + Number(item.durationMinutes ?? 0), 0);
      if (minutes <= 0) return [];
      // As `readSlots` on the server: the location asked for, or the oldest one in the person's range; none outside it.
      const reach = deps.locationIdsOf?.(context) ?? null;
      const inReach = (location: MockRecord) => location.archivedAt == null && (reach === null || reach.includes(location.id));
      const location = search.locationId
        ? store.get("Location", search.locationId)
        : ([...store.all("Location")].filter(inReach).sort((a, b) => a.id.localeCompare(b.id))[0] ?? null);
      if (!location || !inReach(location)) return [];
      const zone = String(location.timeZone);
      const people = workers(store).filter(
        (employee) => (!search.employeeId || employee.id === search.employeeId) && (deps.employeeInRange?.(context, employee, location.id) ?? true),
      );
      const from = Math.max(new Date(search.period.from).getTime(), Date.now());
      const to = new Date(search.period.to).getTime();
      const step = SLOT_STEP_MINUTES * MINUTE_MS;
      const slots = [];
      for (let start = Math.ceil(from / step) * step; start + minutes * MINUTE_MS <= to && slots.length < SLOT_LIMIT; start += step) {
        const local = new Date(start).toLocaleTimeString("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
        const end = start + minutes * MINUTE_MS;
        const localEnd = new Date(end).toLocaleTimeString("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
        // Opening hours of the mock: 08:00 to 18:00.
        if (local < "08:00" || localEnd > "18:00" || localEnd < local) continue;
        const free = people.filter((employee) => !overlaps(store, employee.id, start, end, search.appointmentId ?? null));
        if (free.length > 0) slots.push({ __typename: "Slot", startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), employees: free, travelMinutes: null });
      }
      return slots;
    },
  };

  /** Prices lines as the server does: the service's name and price unless entered, the rate of alpha, half up per line. */
  function priceInput(store: Store, lenient: boolean, lines: { catalogItemId?: string | null; description?: string | null; quantity: string; unitPrice?: { amount: bigint | string } | null; discount?: { amount: bigint | string } | null }[]) {
    const errors: ReturnType<typeof error>[] = [];
    const entries = lines.map((line, index) => {
      // As elsewhere in the mock, an id it does not know stands for its first record of the type. A price check without
      // a service is answered with that one too; an order needs one.
      const item = line.catalogItemId || lenient ? (store.get("CatalogItem", line.catalogItemId ?? "") ?? store.all("CatalogItem")[0] ?? null) : null;
      if (!item) errors.push(error("VALIDATION", "required", "Choose a service.", ["input", "lines", String(index), "catalogItemId"]));
      // As the server: a new order or a price check cannot have an archived service (#132).
      else if ((!lenient || line.catalogItemId) && item.archivedAt) errors.push(error("VALIDATION", "archived", "The service is archived. Choose another one.", ["input", "lines", String(index), "catalogItemId"]));
      if (!/^\d+(\.\d{1,4})?$/.test(line.quantity) || Number(line.quantity) <= 0) errors.push(error("VALIDATION", "not_positive", "The quantity must be above zero.", ["input", "lines", String(index), "quantity"]));
      const unit = BigInt(line.unitPrice?.amount ?? (item?.basePrice as { amount: string } | undefined)?.amount ?? 0);
      const discount = BigInt(line.discount?.amount ?? 0);
      if (discount > (unit * BigInt(Math.round(Number(line.quantity) * 10_000))) / BigInt(10_000)) errors.push(error("VALIDATION", "too_high", "The discount is more than the price of the line.", ["input", "lines", String(index), "discount"]));
      return { item, line, unit, discount };
    });
    if (lines.length === 0) errors.push(error("VALIDATION", "required", "Add at least one service.", ["input", "lines"]));
    if (errors.length > 0) return { errors };
    const priced = calculatePrice(entries.map((entry) => ({ quantity: entry.line.quantity, unitPrice: entry.unit, discount: entry.discount, taxRate: ALPHA_RATE })));
    const documentLines = entries.map((entry, index) => ({
      __typename: "OrderLine",
      id: newId(),
      orderLineId: null,
      catalogItem: ref("CatalogItem", entry.item!.id),
      description: entry.line.description?.trim() || String(entry.item!.name),
      quantity: entry.line.quantity,
      fulfilledQuantity: "0",
      unitPrice: money(entry.unit),
      discount: entry.discount > BigInt(0) ? money(entry.discount) : null,
      taxRate: ALPHA_RATE,
      total: money(priced.lines[index].total),
      fulfilment: "APPOINTMENT",
      isBilled: false,
    }));
    return { errors, priced, lines: documentLines };
  }

  const Mutation: Record<string, Resolver> = {
    orderCreate: (_parent, args, context) => {
      const session = allowed(context, "order.manage");
      const store = deps.storeOf(session.tenantId);
      const input = args.input as { customerId: string; addressId?: string | null; locationId: string; leadId?: string | null; name?: string | null; lines: Parameters<typeof priceInput>[2] };
      const customer = store.get("Customer", input.customerId);
      if (!customer) return { salesOrder: null, errors: [error("VALIDATION", "invalid", "The customer does not exist.", ["input", "customerId"])] };
      if ((input.name?.trim().length ?? 0) > ORDER_NAME_MAX) return { salesOrder: null, errors: [error("VALIDATION", "too_long", `At most ${ORDER_NAME_MAX} characters.`, ["input", "name"])] };
      const result = priceInput(store, false, input.lines);
      if (!result.priced) return { salesOrder: null, errors: result.errors };
      const address = ((customer.addresses ?? []) as { id: string }[]).find((entry) => entry.id === input.addressId) ?? null;
      const now = nowIso();
      const created = store.put({
        __typename: "SalesOrder",
        id: newId(),
        createdAt: now,
        updatedAt: now,
        version: 1,
        number: `SO-${store.all("SalesOrder").length + 1}`,
        name: input.name?.trim() || null,
        status: "REQUESTED",
        customer: ref("Customer", customer.id),
        location: ref("Location", input.locationId),
        address,
        lead: input.leadId ? ref("Lead", input.leadId) : null,
        source: null,
        lines: result.lines,
        holdReason: null,
        cancelReason: null,
        // An order a member enters does not expire (#237).
        expiresAt: null,
        requestedFrom: null,
        requestedTo: null,
        total: money(result.priced.total),
        balance: money(result.priced.total),
        appointments: [],
        invoices: [],
        payments: [],
        custom: {},
        createdById: deps.actorOf(context).id,
      });
      const lead = input.leadId ? store.get("Lead", input.leadId) : null;
      if (lead) winLead(store, lead, created, deps.actorOf(context));
      return { salesOrder: created, errors: [] };
    },
    orderConfirm: (_parent, args, context) => {
      const loaded = load(context, args, "order.manage");
      if ("refusal" in loaded) return loaded.refusal;
      const { store, order } = loaded;
      if (order.status !== "REQUESTED") return { salesOrder: order, errors: [error("INVALID_TRANSITION", null, "Only a requested order can be confirmed.")] };
      const held = visitsOf(store, order).filter((visit) => visit.status === "HELD");
      if (held.length === 0) return { salesOrder: order, errors: [error("GUARD_FAILED", "visit_missing", "The order has no held visit.")] };
      for (const visit of held) bump(visit, { status: "SCHEDULED", holdExpiresAt: null });
      bump(order, { status: "CONFIRMED", expiresAt: null });
      return { salesOrder: order, errors: [] };
    },
    orderDecline: (_parent, args, context) => {
      const loaded = load(context, args, "order.manage");
      if ("refusal" in loaded) return loaded.refusal;
      if (loaded.order.status !== "REQUESTED") return { salesOrder: loaded.order, errors: [error("INVALID_TRANSITION", null, "Only a requested order can be declined.")] };
      const reason = String(args.reason ?? "").trim();
      if (!reason) return { salesOrder: loaded.order, errors: [error("VALIDATION", "required", "Enter the reason.", ["reason"])] };
      return cancel(loaded.store, loaded.order, reason);
    },
    orderCancel: (_parent, args, context) => {
      const loaded = load(context, args, "order.cancel");
      if ("refusal" in loaded) return loaded.refusal;
      if (!["CONFIRMED", "IN_PROGRESS"].includes(String(loaded.order.status))) return { salesOrder: loaded.order, errors: [error("INVALID_TRANSITION", null, "This order cannot be cancelled by the company now.")] };
      const reason = String(args.reason ?? "").trim();
      if (!reason) return { salesOrder: loaded.order, errors: [error("VALIDATION", "required", "Enter the reason.", ["reason"])] };
      return cancel(loaded.store, loaded.order, reason);
    },
    orderCustomerCancel: (_parent, args, context) => {
      const loaded = load(context, args, "order.manage");
      if ("refusal" in loaded) return loaded.refusal;
      if (!["REQUESTED", "CONFIRMED"].includes(String(loaded.order.status))) return { salesOrder: loaded.order, errors: [error("INVALID_TRANSITION", null, "After the first visit has started, only the company can cancel.")] };
      // PILOT-B6 (#451): with chargeFee the fee of the rule goes on a draft invoice; it needs a late cancellation and a fee.
      const { rule, late } = lateNow(loaded.store, loaded.order);
      if (args.chargeFee === true) {
        if (!late) return { salesOrder: loaded.order, errors: [error("VALIDATION", "not_late", "The cancellation is in time, so no fee is charged.", ["chargeFee"])] };
        if (rule.fee <= 0) return { salesOrder: loaded.order, errors: [error("VALIDATION", "fee_missing", "The rule for late cancelling has no fee.", ["chargeFee"])] };
      }
      const answer = cancel(loaded.store, loaded.order, String(args.reason ?? "").trim() || null);
      if (answer.errors.length === 0 && args.chargeFee === true) chargeFee(loaded.store, loaded.order, rule.fee);
      return answer;
    },
    // PILOT-B6.6 (#450), as src/modules/orders/commands.ts: hold, release and rework.
    orderHold: (_parent, args, context) => {
      const loaded = load(context, args, "order.manage");
      if ("refusal" in loaded) return loaded.refusal;
      const { store, order } = loaded;
      const comment = String(args.comment ?? "").trim();
      if (comment.length > REASON_MAX) return { salesOrder: order, errors: [error("VALIDATION", "too_long", "The comment is too long.", ["comment"])] };
      if (!["CONFIRMED", "IN_PROGRESS"].includes(String(order.status))) return { salesOrder: order, errors: [error("INVALID_TRANSITION", null, "Only a confirmed order or one in progress can be put on hold.")] };
      const visits = visitsOf(store, order);
      if (visits.some((visit) => visit.status === "IN_PROGRESS")) {
        return { salesOrder: order, errors: [error("GUARD_FAILED", "visit_running", "A visit of this order has started and is not finished.")] };
      }
      const reason = comment || String(args.reason).toLowerCase();
      for (const visit of visits) if (OPEN_VISITS.includes(String(visit.status))) bump(visit, { status: "CANCELLED", holdExpiresAt: null, cancelReason: reason });
      bump(order, { status: "ON_HOLD", holdReason: args.reason });
      // The office gets a task for the hold, without an assignee, as holdTask on the server.
      const now = nowIso();
      store.put({
        __typename: "Task",
        id: newId(),
        createdAt: now,
        updatedAt: now,
        version: 1,
        title: t("tasks.system.orderHeld", { number: String(order.number) }),
        subject: { type: "SALES_ORDER", id: order.id },
        assignee: null,
        dueAt: null,
        doneAt: null,
        createdBy: { __typename: "Actor", type: "SYSTEM", id: null, name: t("timeline.actor.system") },
      });
      return { salesOrder: order, errors: [] };
    },
    orderRelease: (_parent, args, context) => {
      const loaded = load(context, args, "order.manage");
      if ("refusal" in loaded) return loaded.refusal;
      const { store, order } = loaded;
      if (order.status !== "ON_HOLD") return { salesOrder: order, errors: [error("INVALID_TRANSITION", null, "Only an order on hold can be released.")] };
      // Back to where the work was: in progress if a visit of the order has started, otherwise confirmed.
      const started = visitsOf(store, order).some((visit) => STARTED_VISITS.includes(String(visit.status)));
      bump(order, { status: started ? "IN_PROGRESS" : "CONFIRMED", holdReason: null });
      return { salesOrder: order, errors: [] };
    },
    orderRework: (_parent, args, context) => {
      const loaded = load(context, args, "order.manage");
      if ("refusal" in loaded) return loaded.refusal;
      const { order } = loaded;
      if (order.status !== "COMPLETED") return { salesOrder: order, errors: [error("INVALID_TRANSITION", null, "Only a completed order can be opened again.")] };
      const reason = String(args.reason ?? "").trim();
      if (!reason) return { salesOrder: order, errors: [error("VALIDATION", "required", "Enter the reason.", ["reason"])] };
      // The order needs a new visit; when it is finished, the order is completed again (completeOrder of the schedule).
      bump(order, { status: "IN_PROGRESS", completedAt: null });
      return { salesOrder: order, errors: [] };
    },
    appointmentHold: (_parent, args, context) => {
      const session = allowed(context, "schedule.manage");
      const store = deps.storeOf(session.tenantId);
      const input = args.input as { orderId?: string | null; kind: string; startsAt: Date | string; endsAt: Date | string; addressId?: string | null; locationId: string; employeeIds: string[]; followUpOfId?: string | null };
      const startsAt = new Date(input.startsAt).getTime();
      const endsAt = new Date(input.endsAt).getTime();
      const id = typeof args.id === "string" ? args.id : null;
      const current = id ? store.get("Appointment", id) : null;
      if (id && !current) return { appointment: null, errors: [error("NOT_FOUND", null, "No visit has this id.", ["id"])] };
      if (current && current.status === "HELD" && Date.parse(String(current.holdExpiresAt)) <= Date.now()) {
        bump(current, { status: "CANCELLED" });
        return { appointment: current, errors: [error("GUARD_FAILED", "hold_expired", "The held time is no longer kept.")] };
      }
      // As the server: a move of a hold names the version it saw (#154).
      if (current && typeof args.version === "number" && args.version !== current.version) {
        return { appointment: current, errors: [error("CONFLICT", "version_old", "The visit was changed in the meantime.")] };
      }
      if (input.employeeIds.length === 0) return { appointment: current, errors: [error("VALIDATION", "required", "Choose who comes.", ["input", "employeeIds"])] };
      if (input.employeeIds.some((employeeId) => overlaps(store, employeeId, startsAt, endsAt, id))) {
        return { appointment: current, errors: [error("CONFLICT", "time_taken", "Someone on the team is not free at this time.")] };
      }
      const order = input.orderId ? store.get("SalesOrder", input.orderId) : null;
      const address = order && input.addressId ? ((order.address as { id?: string } | null)?.id === input.addressId ? order.address : null) : (order?.address ?? null);
      const fields = {
        order: order ? ref("SalesOrder", order.id) : null,
        kind: input.kind,
        startsAt: new Date(startsAt).toISOString(),
        endsAt: new Date(endsAt).toISOString(),
        holdExpiresAt: new Date(Date.now() + HOLD_MINUTES * MINUTE_MS).toISOString(),
        address,
        location: ref("Location", input.locationId),
        assignees: input.employeeIds.map((employeeId) => ref("Employee", employeeId)),
        followUpOf: input.followUpOfId ? ref("Appointment", input.followUpOfId) : null,
      };
      // As the server: a hold moved without its order leaves the order (#154).
      const before = current ? store.get("SalesOrder", idOf(current.order) ?? "") : null;
      if (before && before.id !== order?.id) before.appointments = (before.appointments as { id: string }[]).filter((entry) => entry.id !== current!.id);
      const visit = current ? bump(current, fields) : store.put({ __typename: "Appointment", id: newId(), createdAt: nowIso(), updatedAt: nowIso(), version: 1, status: "HELD", ...fields });
      if (order && !(order.appointments as { id: string }[]).some((entry) => entry.id === visit.id)) (order.appointments as unknown[]).push(ref("Appointment", visit.id));
      return { appointment: visit, errors: [] };
    },
    appointmentConfirm: (_parent, args, context) => {
      const session = allowed(context, "schedule.manage");
      const store = deps.storeOf(session.tenantId);
      expireHolds(store);
      const visit = store.get("Appointment", String(args.id));
      if (!visit) return { appointment: null, errors: [error("NOT_FOUND", null, "No visit has this id.", ["id"])] };
      if (visit.status !== "HELD") return { appointment: visit, errors: [error("GUARD_FAILED", "hold_expired", "The held time is no longer kept.")] };
      const order = store.get("SalesOrder", idOf(visit.order) ?? "");
      if (!order || !["CONFIRMED", "IN_PROGRESS"].includes(String(order.status))) {
        return { appointment: visit, errors: [error("INVALID_TRANSITION", null, "A visit of a requested order is confirmed with the order.")] };
      }
      bump(visit, { status: "SCHEDULED", holdExpiresAt: null });
      return { appointment: visit, errors: [] };
    },
  };

  return { Query, Mutation, priceLines: priceInput };
}
