import { formatClock, formatDate } from "@/ui/format";
import { t } from "@/ui/messages";

export interface CustomerVisit {
  id: string;
  status: string;
  startsAt: string;
  endsAt: string;
  serviceNames: string[];
  specialistName: string | null;
}

/** The visits that are still to come: planned or held, and not yet ended. */
const COMING = new Set(["HELD", "SCHEDULED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"]);

export const isComing = (visit: CustomerVisit, now: number) => COMING.has(visit.status) && Date.parse(visit.endsAt) > now;

/** "Thursday, June 12, 10:00–11:30" in the time zone of the company. */
export function visitTime(visit: CustomerVisit, company: { timeZone: string; locale: string }): string {
  return t("portal.visit.time", {
    date: formatDate(visit.startsAt, company.timeZone, company.locale),
    from: formatClock(visit.startsAt, company.timeZone, company.locale),
    to: formatClock(visit.endsAt, company.timeZone, company.locale),
  });
}

/** The first coming visit of a list of orders, with its order. */
export function nextVisit<Order extends { appointments: CustomerVisit[] }>(orders: Order[], now: number): { order: Order; visit: CustomerVisit } | null {
  let best: { order: Order; visit: CustomerVisit } | null = null;
  for (const order of orders) {
    for (const visit of order.appointments) {
      if (isComing(visit, now) && (!best || visit.startsAt < best.visit.startsAt)) best = { order, visit };
    }
  }
  return best;
}

/** The services of the visits of an order, or a plain word if it has none. */
export function servicesOf(visits: { serviceNames: string[] }[]): string {
  const names = [...new Set(visits.flatMap((visit) => visit.serviceNames))];
  return names.length > 0 ? names.join(", ") : t("portal.orders.noServices");
}
