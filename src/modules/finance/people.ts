import type { CommandScope } from "@/platform/commands";
import type { MessageKey } from "@/ui/messages";
import { formatMoney } from "@/ui/format";

// Money cases that only a person can settle (PILOT-B5, review of #708): a task of the system for the owner of the
// company, once per cause, so it shows in their tasks and they are told. A log line alone is read by nobody.

// The tasks are loaded when they are needed: their module loads the workflows, which load finance.
const tasks = () => import("@/modules/tasks/commands");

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
