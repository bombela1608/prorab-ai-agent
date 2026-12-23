import type { CommandScope } from "@/platform/commands";
import type { Transaction } from "@/platform/db";
import type { DomainEvent } from "@/platform/events";
import { log } from "@/platform/log";
import { paymentProviderFor, type RefundAnswer } from "@/platform/payments";
import { withTenant } from "@/platform/tenancy";
import { formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { releaseRefundMoney, settleRefund } from "./billing";
import { ownerTask } from "./people";

// Card refunds go to the payment provider in the worker, never inside the transaction of the command (PILOT-B5). The
// id of our refund is the idempotency key at the provider, so a request sent again after a lost answer or a restart
// gives back the money once.

/** Asks the worker to send a card refund to the provider. */
export const REFUND_REQUESTED = "refund.requested";
/** The status of a payment whose money the bank took back in a lost dispute. */
const CHARGED_BACK = "charged_back";

/**
 * Sends a refund to the provider and saves the answer. A refund that has an answer already is left alone, so a repeated
 * event does nothing. When the provider cannot be reached, the error goes up and the event bus tries again with the same
 * key. `pending` waits for the message of the provider (src/modules/finance/provider-messages.ts).
 * Cost: one read, one request to the provider, one transaction.
 */
export async function sendRefund(event: DomainEvent): Promise<void> {
  const { tenantId } = event;
  const refundId = event.entity.id;
  const refund = await withTenant(tenantId, (tx) => tx.refund.findUnique({ where: { id: refundId }, include: { payment: true } }));
  if (!refund || refund.providerRef || refund.settledAt || refund.failedAt) return;
  const provider = await paymentProviderFor(tenantId);
  const answer = await provider.refund({
    accountRef: refund.payment.providerAccountRef,
    paymentRef: refund.payment.providerRef ?? refund.paymentId,
    amount: refund.amount,
    currency: refund.currency,
    idempotencyKey: refund.idempotencyKey,
  });
  await withTenant(tenantId, (tx) => applyRefundAnswer(tx, { tenantId, requestId: event.id, refundId, provider: provider.name, answer }));
}

/**
 * Saves what the provider says of a refund, from its answer or from its message. `succeeded` settles the refund;
 * `failed` puts its money back on the invoice (releaseRefundMoney); `pending` only keeps the id at the provider. A refund
 * that is settled or failed already is left alone, so an answer and a message of the same refund, in any order and as
 * often as they come, change it once. Locks the payment, then the refund, then the invoice, in the order of
 * refundPayment, so the two never wait for each other (review of #646). `no key update`, not `update`: a credit note
 * that holds the invoice writes allocations, whose foreign key takes a key-share lock of the payment, and `for update`
 * would wait for it while the credit note waits for the invoice. The deadlock is a test in refunds.test.ts.
 */
export async function applyRefundAnswer(
  tx: Transaction,
  input: { tenantId: string; requestId: string; refundId: string; provider: string; answer: RefundAnswer },
): Promise<void> {
  const { tenantId, refundId, answer } = input;
  const found = await tx.refund.findUnique({ where: { id: refundId }, select: { paymentId: true } });
  if (!found) return;
  await tx.$executeRaw`select 1 from payment where id = ${found.paymentId}::uuid for no key update`;
  await tx.$executeRaw`select 1 from refund where id = ${refundId}::uuid for update`;
  const current = await tx.refund.findUniqueOrThrow({ where: { id: refundId }, include: { payment: { select: { id: true, customerId: true, amount: true, currency: true, status: true } } } });
  if (current.settledAt || current.failedAt) return;
  // A pending answer was saved; the same answer again changes nothing.
  if (answer.status === "pending" && current.providerRef) return;
  const now = new Date();
  await tx.refund.update({
    where: { id: refundId },
    data: { provider: input.provider, providerRef: answer.ref, ...(answer.status === "failed" ? { failedAt: now } : {}), updatedAt: now, version: { increment: 1 } },
  });
  const scope: CommandScope = { tx, tenantId, actor: { type: "system", id: null }, requestId: input.requestId, now, can: () => true };
  if (answer.status === "succeeded") {
    await settleRefund(scope, refundId);
    // The bank took the payment back in a lost dispute while this refund waited, so the customer may have the money
    // twice. Only a person can ask for it back (review of #646): the owner gets a task, once for the refund (review of #708).
    if (current.payment.status === CHARGED_BACK) {
      log.warn("Refund settled after the payment was charged back", { tenantId, refundId, paymentId: current.paymentId });
      await ownerTask(scope, { cause: `refund_after_chargeback:${refundId}`, title: "tasks.system.refundAfterChargeback", paymentId: current.paymentId, amount: current.amount });
    }
  }
  if (answer.status === "failed") {
    await releaseRefundMoney(scope, refundId);
    log.warn("Refund failed at the payment provider", { tenantId, refundId, reason: answer.failureReason ?? null });
    // The customer waits for money that did not go back; the owner gives it another way or tries again (review of #708).
    await ownerTask(scope, { cause: `refund_failed:${refundId}`, title: "tasks.system.refundFailed", paymentId: current.paymentId, amount: current.amount });
    // Those who may refund hear of it too (payment_problem of #729), from the answer and from the message alike.
    await tellRefundFailed(scope, current);
  }
}

/**
 * Tells those who may refund that the provider refused a refund: payment_problem about its payment (PILOT-B10). The
 * refund is the cause, so an event delivered again or a second worker tells no one twice. The notice names the
 * customer, the amount of the refund and that of the payment, never the card or the words of the provider. Cost: one read; those of notify.
 */
async function tellRefundFailed(scope: CommandScope, refund: { id: string; amount: bigint; payment: { id: string; customerId: string; amount: bigint; currency: string } }): Promise<void> {
  // Notices read the ranges of finance, so notify is loaded here and not at the top, which would make a cycle.
  const { notify } = await import("@/modules/notifications");
  const { payment } = refund;
  const customer = await scope.tx.customer.findUnique({ where: { id: payment.customerId }, select: { displayName: true } });
  // The refund of the whole payment, as "$25.00 of $100.00" (review of #729).
  const number = t("notifications.partOf", { part: formatMoney(refund.amount, payment.currency), whole: formatMoney(payment.amount, payment.currency) });
  await notify(scope.tx, scope, { topic: "payment_problem", subject: { type: "payment", id: payment.id, label: customer?.displayName ?? number }, cause: `refund_failed:${refund.id}`, values: { number } });
}
