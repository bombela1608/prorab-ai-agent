import type { WorkVisitFragment } from "@/generated/graphql/staff";
import { dateInZone } from "@/platform/time/zones";
import { t } from "@/ui/messages";
import { otherPlannedDay, REASON_STEPS, STEPS, type Step } from "../calendar/visit-model";

// What the page of a specialist shows and offers (MVP-F8). The rules of the steps are those of the appointment
// workflow; the server sends the allowed ones in `allowedEvents`.

export type WorkVisit = WorkVisitFragment;
export { otherPlannedDay, REASON_STEPS, type Step };

/** The count of visits in the heading of a day: "1 visit", "2 visits" (#274). */
export function visitCount(count: number): string {
  return count === 1 ? t("work.countOne") : t("work.countMany", { count });
}

/** The way through a visit, in order. The large button shows the first one that is allowed. */
const WAY: readonly Step[] = ["departed", "arrived", "started", "finished"];
/** A visit at the location has no way there: it starts with Start. */
const AT_LOCATION: readonly Step[] = ["started", "finished"];

/** Visits that still need the specialist. Held visits are not booked yet, so they are not shown. */
const OPEN = new Set(["SCHEDULED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"]);
/** Visits that are over: they are listed below. */
const OVER = new Set(["COMPLETED", "INCOMPLETE", "NO_SHOW", "CANCELLED"]);

/** How many days ahead the page shows, after today. */
export const DAYS_AHEAD = 7;

/** The step of the large button, or null when nothing is left to do. */
export function nextStep(visit: WorkVisit): Step | null {
  const way = visit.kind === "ON_PREMISES" ? AT_LOCATION : WAY;
  return way.find((step) => visit.allowedEvents.includes(step)) ?? null;
}

/** The other steps allowed now, for the menu: skipping a step, Must come again and Customer absent. */
export function otherSteps(visit: WorkVisit): Step[] {
  const next = nextStep(visit);
  return STEPS.filter((step) => step !== next && visit.allowedEvents.includes(step));
}

/** Open visits by day, from today on, and the visits that are over, newest first. */
export function groupVisits(visits: WorkVisit[], zone: string): { days: { date: string; visits: WorkVisit[] }[]; over: WorkVisit[] } {
  const byStart = [...visits].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  const days = new Map<string, WorkVisit[]>();
  for (const visit of byStart.filter((entry) => OPEN.has(entry.status))) {
    const date = dateInZone(new Date(visit.startsAt), zone);
    days.set(date, [...(days.get(date) ?? []), visit]);
  }
  return {
    days: [...days.entries()].map(([date, entries]) => ({ date, visits: entries })),
    over: byStart.filter((entry) => OVER.has(entry.status)).reverse(),
  };
}

type Address = { line1: string; line2?: string | null; city: string; region?: string | null; postalCode?: string | null };

/** Where the visit is: the address of the customer, or the location for a visit there. */
export function placeOf(visit: WorkVisit): Address | null {
  return visit.address?.address ?? visit.location.address ?? null;
}

/** The address on one line, as maps understand it. */
export function addressText(address: Address): string {
  return [address.line1, address.line2, address.city, [address.region, address.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
}

/** A link that the phone opens in its map application. */
export function mapsHref(address: Address): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressText(address))}`;
}

/** A link that the phone opens as a call to the main phone of the customer, or null without a phone. */
export function phoneHref(visit: WorkVisit): string | null {
  const phones = (visit.order?.customer.contacts ?? []).filter((contact) => contact.kind === "PHONE");
  const main = phones.find((contact) => contact.isPrimary) ?? phones[0];
  return main ? `tel:${main.value.replace(/[^\d+]/g, "")}` : null;
}

/** True if the visit is one of this employee's. A visit given to someone else is no longer theirs. */
export function isMine(visit: WorkVisit, employeeId: string | null): boolean {
  return employeeId !== null && visit.assignees.some((employee) => employee.id === employeeId);
}

/** The status after each step, as in the appointment workflow. */
export const STATUS_AFTER: Record<Step, string> = {
  departed: "EN_ROUTE",
  arrived: "ARRIVED",
  started: "IN_PROGRESS",
  finished: "COMPLETED",
  return_needed: "INCOMPLETE",
  customer_absent: "NO_SHOW",
};

/** The steps allowed in each status, as in the appointment workflow. A test compares both with the workflow. */
export const STEPS_IN: Record<string, readonly Step[]> = {
  SCHEDULED: ["departed", "started", "customer_absent"],
  EN_ROUTE: ["arrived", "started", "customer_absent"],
  ARRIVED: ["started", "customer_absent"],
  IN_PROGRESS: ["finished", "return_needed"],
};

/** A step that waits on the phone. Its time is when the button was pressed; the note or reason goes with it. */
export interface WaitingStep {
  visitId: string;
  step: Step;
  occurredAt: string;
  text: string | null;
}

/**
 * The visit as it will be once its waiting steps are sent: the page shows it at once, also without a connection.
 * A step that the status does not allow leaves the visit as it is; the server then refuses it with the reason.
 */
export function withWaiting(visit: WorkVisit, waiting: readonly WaitingStep[]): WorkVisit {
  let status = visit.status;
  let allowed = visit.allowedEvents;
  for (const entry of waiting.filter((item) => item.visitId === visit.id)) {
    if (!allowed.includes(entry.step)) continue;
    status = STATUS_AFTER[entry.step] as WorkVisit["status"];
    allowed = [...(STEPS_IN[status] ?? [])];
  }
  return status === visit.status ? visit : { ...visit, status, allowedEvents: allowed };
}

/** Visits that have started: photos, notes and payments belong to the work. */
const STARTED = new Set(["IN_PROGRESS", "COMPLETED", "INCOMPLETE"]);

/** Photos, notes and payments can be added from the start of the visit until the end of its day (MVP-F8). */
export function extrasOpen(visit: WorkVisit, zone: string, now: Date): boolean {
  return visit.order !== null && STARTED.has(visit.status) && dateInZone(new Date(visit.startsAt), zone) === dateInZone(now, zone);
}

export const customerOf = (visit: WorkVisit) => visit.order?.customer.displayName ?? t("calendar.noCustomer");
export const servicesOf = (visit: WorkVisit) => visit.order?.lines.map((line) => line.catalogItem?.name ?? line.description).join(", ") ?? "";
