// The `data-tour` values of the elements that the tours of the demo show (PILOT-F11). Without "use client", so server
// and client pages can import them. A step finds its element only by these, never by class or text.

import { DEMO_BANNER_TARGET } from "@/ui/demo-tour-events";

export const TOUR_TARGET = {
  dashboardNumbers: "dashboard-numbers",
  conversation: "conversation",
  leadStages: "lead-stages",
  quoteLines: "quote-lines",
  orderSteps: "order-steps",
  calendar: "calendar",
  invoiceMoney: "invoice-money",
  paymentsList: "payments-list",
  customerHistory: "customer-history",
  workVisits: "work-visits",
  visitNextStep: "visit-next-step",
  visitSteps: "visit-steps",
  visitExtras: "visit-extras",
  demoBanner: DEMO_BANNER_TARGET,
} as const;

export type TourTarget = (typeof TOUR_TARGET)[keyof typeof TOUR_TARGET];
