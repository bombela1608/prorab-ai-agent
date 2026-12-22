import type { OrderFieldsFragment } from "@/generated/graphql/staff";
import { HOUR_MS } from "@/platform/time/units";
import { t } from "@/ui/messages";
import type { Step } from "@/ui/steps";

export type Order = OrderFieldsFragment;
export type Visit = Order["appointments"][number];

/** Visits that still need their employee. A held one keeps its time for 10 minutes. */
export const OPEN_VISITS = new Set(["HELD", "SCHEDULED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"]);

/**
 * Events of an order that waits for a step before its next visit (PILOT-B6.6): an order on hold is released first, and
 * a completed one is opened again.
 */
const WAITING = ["hold_released", "rework_opened"];

export type OrderAction =
  | { kind: "confirm" }
  | { kind: "planVisit" }
  | { kind: "planReturn"; followUpOfId: string }
  | { kind: "cancel"; disabledReason: "visit_running" | null }
  | { kind: "hold"; disabledReason: "visit_running" | null }
  | { kind: "release" }
  | { kind: "rework" };

export const openVisits = (order: Order) => order.appointments.filter((visit) => OPEN_VISITS.has(visit.status));
const heldVisits = (order: Order, now: number) => order.appointments.filter((visit) => visit.status === "HELD" && (!visit.holdExpiresAt || Date.parse(visit.holdExpiresAt) > now));

/** Visits that still take place, as COMING_VISITS in src/modules/orders/cancel.ts: the next of them decides what is late. */
const COMING_VISITS = new Set(["HELD", "SCHEDULED", "EN_ROUTE", "ARRIVED"]);

/**
 * The next visit when cancelling the order now is late under the rule: less than `freeHours` before it, as the server
 * counts it (PILOT-B6). Null when the cancellation is in time or the order has no coming visit.
 */
export function lateVisit(order: Order, freeHours: number, now: number): Visit | null {
  const next = order.appointments.filter((visit) => COMING_VISITS.has(visit.status)).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  return next && now >= Date.parse(next.startsAt) - freeHours * HOUR_MS ? next : null;
}

/**
 * The steps an order offers now: one main step, and the others for the menu. Every step comes from `allowedEvents` of the
 * order or from its visits and the person's right to plan them; no list of statuses decides it.
 */
export function orderActions(order: Order, can: (permission: string) => boolean, now: number = Date.now()): { main: OrderAction | null; menu: OrderAction[] } {
  const events = new Set(order.allowedEvents);
  const canPlan = can("schedule.manage");
  const open = openVisits(order);
  let main: OrderAction | null = null;
  if (events.has("confirmed")) {
    // A request is confirmed with its held visit; without one, planning the visit confirms it.
    if (heldVisits(order, now).length > 0) main = { kind: "confirm" };
    else if (canPlan) main = { kind: "planVisit" };
  } else if (open.length === 0 && canPlan && events.size > 0 && !WAITING.some((event) => events.has(event))) {
    // A confirmed or started order without an open visit needs one, a return visit after "return needed".
    const last = [...order.appointments].sort((a, b) => b.startsAt.localeCompare(a.startsAt))[0];
    const returned = last?.status === "INCOMPLETE" && !order.appointments.some((visit) => visit.followUpOf?.id === last.id);
    main = returned ? { kind: "planReturn", followUpOfId: last.id } : { kind: "planVisit" };
  }
  // PILOT-F8.6: an order on hold is released first, and a completed one is opened again for rework.
  const canManage = can("order.manage");
  if (canManage && events.has("hold_released")) main = { kind: "release" };
  else if (canManage && events.has("rework_opened")) main = { kind: "rework" };
  const running = order.appointments.some((visit) => visit.status === "IN_PROGRESS") ? ("visit_running" as const) : null;
  // Cancel only with a way to cancel that the dialog offers: an allowed event alone may need order.cancel (#154).
  const choices = cancelChoices(order, can);
  const menu: OrderAction[] = [
    // Holding cancels the open visits, and is refused while one runs, as cancelling is (PILOT-B6.6).
    ...(canManage && events.has("hold_placed") ? [{ kind: "hold" as const, disabledReason: running }] : []),
    ...(choices.customer || choices.company ? [{ kind: "cancel" as const, disabledReason: running }] : []),
  ];
  return { main, menu };
}

/** Who may cancel now, and with which event: the customer, and the company by declining a request or cancelling an order. */
export function cancelChoices(order: Order, can: (permission: string) => boolean) {
  const events = new Set(order.allowedEvents);
  return {
    customer: events.has("customer_cancelled"),
    company: events.has("declined") ? ("declined" as const) : events.has("business_cancelled") && can("order.cancel") ? ("business_cancelled" as const) : null,
  };
}

/**
 * What the invoices of an order bill: the sum of those that are not void, or null without any. The invoice bills what
 * was done, which may differ from what was ordered (#252).
 */
export function invoicedTotal(invoices: readonly { status: string; total: { amount: string } }[]): bigint | null {
  const counted = invoices.filter((invoice) => invoice.status !== "VOID");
  return counted.length > 0 ? counted.reduce((sum, invoice) => sum + BigInt(invoice.total.amount), BigInt(0)) : null;
}

/** The way of an order through its workflow. A cancelled order shows where it stopped. */
const FLOW = ["REQUESTED", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CLOSED"];

/**
 * The step bar of an order. A cancelled order marks as failed the furthest step it reached, read from the statuses of
 * its history (#154); without them, the first.
 */
export function flowSteps(status: string, reached: readonly string[]): Step[] {
  const furthest = Math.max(0, ...reached.map((entry) => FLOW.indexOf(entry.toUpperCase())));
  // An order on hold stays at the step it had reached (PILOT-F8.6).
  const at = status === "ON_HOLD" ? furthest : FLOW.indexOf(status);
  return FLOW.map((key, index) => ({
    key,
    label: t(`status.salesOrder.${key}` as never),
    state: status === "CANCELLED" ? (index < furthest ? "done" : index === furthest ? "failed" : "next") : index < at ? "done" : index === at ? "current" : "next",
  }));
}

/**
 * The suggested length of a visit for its services, in minutes: each line counts once, whatever its quantity, as the
 * server counts them (MVP-B7). Lines without a length add nothing.
 */
export function suggestedMinutes(durations: readonly (number | null | undefined)[]): number {
  return durations.reduce<number>((sum, minutes) => sum + (minutes ?? 0), 0);
}
