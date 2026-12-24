import type { CommandScope } from "@/platform/commands";
import { t, type MessageKey } from "@/ui/messages";
import { formatMoney } from "@/ui/format";

// Money cases that only a person can settle (PILOT-B5, review of #708): a task of the system for the owner of the
// company, once per cause, so it shows in their tasks and they are told. A log line alone is read by nobody.

// The tasks are loaded when they are needed: their module loads the workflows, which load finance.
const tasks = () => import("@/modules/tasks/commands");
// Notices read the ranges of finance, so they are loaded the same way.
const notifications = () => import("@/modules/notifications");

/**
 * Makes a task for the owner of the company on a payment, once for its cause. The title names the customer and the
 * amount. A company without an active owner gets the task without a person, which everyone who may read the payment
 * sees. Cost: two reads and one insert, and a notice when the task is new.
 */
export async function ownerTask(scope: CommandScope, input: { cause: string; title: MessageKey; paymentId: string; amount: bigint }): Promise<void> {
  const { tx } = scope;
  const payment = await tx.payment.findUniqueOrThrow({ where: { id: input.paymentId }, select: { currency: true, customer: { select: { displayName: true } } } });
  const owner = await tx.membership.findFirst({ where: { isOwner: true, status: "active" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true } });
  await (await tasks()).makeSystemTask(scope, {
    cause: input.cause,
    title: { key: input.title, values: { name: payment.customer.displayName, amount: formatMoney(input.amount, payment.currency) } },
    subject: { type: "payment", id: input.paymentId },
    assigneeId: owner?.id ?? null,
  });
}

/**
 * Tells those who may refund that a payment needs attention: payment_problem about the payment, on the page and by email
 * as each member chose, once for its cause (PILOT-B10). The notice names the customer, the amount at stake and that of
 * the payment, never the card or the words of the provider. Cost: one read; those of notify.
 */
export async function tellPaymentProblem(scope: CommandScope, input: { cause: string; paymentId: string; amount: bigint }): Promise<void> {
  const payment = await scope.tx.payment.findUniqueOrThrow({ where: { id: input.paymentId }, select: { amount: true, currency: true, customer: { select: { displayName: true } } } });
  // The amount at stake of the whole payment, as "$25.00 of $100.00" (review of #729).
  const number = t("notifications.partOf", { part: formatMoney(input.amount, payment.currency), whole: formatMoney(payment.amount, payment.currency) });
  await (await notifications()).notify(scope.tx, scope, { topic: "payment_problem", subject: { type: "payment", id: input.paymentId, label: payment.customer.displayName }, cause: input.cause, values: { number } });
}
