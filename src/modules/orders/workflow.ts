import type { Effect, Guard } from "@/platform/transitions/definitions";

// Guards and effects of the order workflow for hold and rework: PILOT-B6 in docs/milestones/pilot/backend.md.

const tasks = () => import("@/modules/tasks/commands");

/** Visits whose work has started: the order has some fulfilment, so a release takes it back to `in_progress`. */
const STARTED_VISITS = ["in_progress", "completed", "incomplete"];

/** Release row to `confirmed`: no visit of the order has started. */
export const noFulfilmentStarted: Guard = async ({ scope, record }) =>
  (await scope.tx.appointment.count({ where: { orderId: record.id, status: { in: STARTED_VISITS } } })) === 0
    ? null
    : { code: "GUARD_FAILED", reason: "fulfilment_started", message: "Work on this order has started." };

/** Release row to `in_progress`: a visit of the order has started. */
export const fulfilmentStarted: Guard = async ({ scope, record }) =>
  (await scope.tx.appointment.count({ where: { orderId: record.id, status: { in: STARTED_VISITS } } })) > 0
    ? null
    : { code: "GUARD_FAILED", reason: "fulfilment_missing", message: "No work on this order has started." };

/** The office gets a task for an order put on hold, so it is not forgotten. One task for each hold. */
export const holdTask: Effect = async ({ scope, record }) => {
  await (await tasks()).makeSystemTask(scope, {
    cause: `hold_placed:${record.id}:${String(record.version)}`,
    title: { key: "tasks.system.orderHeld", values: { number: String(record.number) } },
    subject: { type: "sales_order", id: record.id },
  });
};

/** A released order has no hold reason. */
export const clearHoldReason: Effect = async ({ scope, record }) => {
  await scope.tx.salesOrder.update({ where: { id: record.id }, data: { holdReason: null } });
};
