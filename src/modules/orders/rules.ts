// Values of orders that the commands and the reads share: MVP-B6 in docs/milestones/mvp/backend.md.

/** The event of the timer of an unconfirmed order. */
export const REQUEST_EXPIRED = "request_expired";

/** Events of an order that people send through an operation, with the permission of each. */
export const ORDER_EVENT_PERMISSIONS: Record<string, string> = {
  confirmed: "order.manage",
  declined: "order.manage",
  customer_cancelled: "order.manage",
  business_cancelled: "order.cancel",
  hold_placed: "order.manage",
  hold_released: "order.manage",
  rework_opened: "order.manage",
};
