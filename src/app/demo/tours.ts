import { t, type MessageKey } from "@/ui/messages";
import type { TourStep } from "@/ui/tour";
import { DEMO_SLUG, type DemoRole } from "./paths";
import { TOUR_TARGET, type TourTarget } from "./tour-targets";

// The two tours of the demo (PILOT-F11): the office tour for the owner, the phone tour for the specialist. Steps open
// records only through the ids of demoRecords. The texts are in the message files under `tour`.

export type TourName = "office" | "phone";

/** The tour that a demo session of the role starts with. */
export const TOUR_OF_ROLE: Record<DemoRole, TourName> = {
  owner: "office",
  specialist: "phone",
};

/** The ids of the records of the tour, as the query demoRecords gives them. */
export interface DemoRecordIds {
  order: string;
  quote: string;
  invoice: string;
  conversation: string;
  visit: string;
  customer: string;
}

/** A step: the element, the page of the step (none for the last one, which is on any page) and the keys of its texts. */
interface StepPlan {
  title: MessageKey;
  body: MessageKey;
  target: TourTarget;
  page: ((ids: DemoRecordIds) => string) | null;
}

const at = (id: string) => encodeURIComponent(id);

/**
 * The office tour. The table of PILOT-F11 has 12 steps; 7 (shifts, `/team/shifts`) and 11 (settings of AI,
 * `/settings/assistant`) wait for their pages, see LEFT_OUT_STEPS.
 */
export const OFFICE_TOUR: readonly StepPlan[] = [
  {
    title: "tour.office.numbers.title",
    body: "tour.office.numbers.body",
    target: TOUR_TARGET.dashboardNumbers,
    page: () => "",
  },
  {
    title: "tour.office.inbox.title",
    body: "tour.office.inbox.body",
    target: TOUR_TARGET.conversation,
    page: (ids) => `/inbox/${at(ids.conversation)}`,
  },
  {
    title: "tour.office.leads.title",
    body: "tour.office.leads.body",
    target: TOUR_TARGET.leadStages,
    page: () => "/leads",
  },
  {
    title: "tour.office.quote.title",
    body: "tour.office.quote.body",
    target: TOUR_TARGET.quoteLines,
    page: (ids) => `/quotes/${at(ids.quote)}`,
  },
  {
    title: "tour.office.order.title",
    body: "tour.office.order.body",
    target: TOUR_TARGET.orderSteps,
    page: (ids) => `/orders/${at(ids.order)}`,
  },
  {
    title: "tour.office.calendar.title",
    body: "tour.office.calendar.body",
    target: TOUR_TARGET.calendar,
    page: () => "/calendar",
  },
  {
    title: "tour.office.invoice.title",
    body: "tour.office.invoice.body",
    target: TOUR_TARGET.invoiceMoney,
    page: (ids) => `/invoices/${at(ids.invoice)}`,
  },
  {
    title: "tour.office.payments.title",
    body: "tour.office.payments.body",
    target: TOUR_TARGET.paymentsList,
    page: () => "/payments",
  },
  {
    title: "tour.office.customer.title",
    body: "tour.office.customer.body",
    target: TOUR_TARGET.customerHistory,
    page: (ids) => `/customers/${at(ids.customer)}`,
  },
  {
    title: "tour.office.end.title",
    body: "tour.office.end.body",
    target: TOUR_TARGET.demoBanner,
    page: null,
  },
];

/** The phone tour: the day of Dina Roy, the specialist, on her visit of the order of the tour. */
export const PHONE_TOUR: readonly StepPlan[] = [
  {
    title: "tour.phone.visits.title",
    body: "tour.phone.visits.body",
    target: TOUR_TARGET.workVisits,
    page: () => "/work",
  },
  {
    title: "tour.phone.nextStep.title",
    body: "tour.phone.nextStep.body",
    target: TOUR_TARGET.visitNextStep,
    page: (ids) => `/work/${at(ids.visit)}`,
  },
  {
    title: "tour.phone.offline.title",
    body: "tour.phone.offline.body",
    target: TOUR_TARGET.visitSteps,
    page: (ids) => `/work/${at(ids.visit)}`,
  },
  {
    title: "tour.phone.extras.title",
    body: "tour.phone.extras.body",
    target: TOUR_TARGET.visitExtras,
    page: (ids) => `/work/${at(ids.visit)}`,
  },
  {
    title: "tour.phone.end.title",
    body: "tour.phone.end.body",
    target: TOUR_TARGET.demoBanner,
    page: null,
  },
];

export const TOURS: Record<TourName, readonly StepPlan[]> = {
  office: OFFICE_TOUR,
  phone: PHONE_TOUR,
};

/** Steps of the table of PILOT-F11 that are left out until their pages are on main. */
export const LEFT_OUT_STEPS = [
  { tour: "office", number: 7, page: "/team/shifts", story: "PILOT-F8" },
  {
    tour: "office",
    number: 11,
    page: "/settings/assistant",
    story: "PILOT-F3",
  },
] as const;

/** The steps of a tour with their texts and pages in the demo company. `action` is the button of the last step. */
export function demoTourSteps(
  name: TourName,
  ids: DemoRecordIds,
  action: TourStep["action"],
): TourStep[] {
  const base = `/t/${DEMO_SLUG}`;
  const plans = TOURS[name];
  return plans.map((plan, index) => ({
    target: plan.target,
    title: t(plan.title),
    body: t(plan.body),
    ...(plan.page ? { path: `${base}${plan.page(ids)}` } : {}),
    ...(index === plans.length - 1 && action ? { action } : {}),
  }));
}
