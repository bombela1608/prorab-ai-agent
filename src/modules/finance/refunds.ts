import type { CommandScope } from "@/platform/commands";
import type { DomainEvent } from "@/platform/events";
import { log } from "@/platform/log";
import { paymentProviderFor } from "@/platform/payments";
import { withTenant } from "@/platform/tenancy";
import { formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { releaseRefundMoney, settleRefund } from "./billing";

// Card refunds go to the payment provider in the worker, never inside the transaction of the command (PILOT-B5). The
// id of our refund is the idempotency key at the provider, so a request sent again after a lost answer or a restart
// gives back the money once.

/** Asks the worker to send a card refund to the provider. */
export const REFUND_REQUESTED = "refund.requested";

/**
 * Sends a refund to the provider and saves the answer. A refund that has an answer already is left alone, so a repeated
 * event does nothing. When the provider cannot be reached, the error goes up and the event bus tries again with the same
 * key. `succeeded` settles the refund; `failed` puts its money back on the invoice (releaseRefundMoney); `pending` waits for
 * the message of the provider.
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
  await withTenant(tenantId, async (tx) => {
    // The payment first, then the refund and the invoice, in the order of refundPayment, so the two never wait for each
    // other (review of #646). `no key update`, not `update`: a credit note that holds the invoice writes allocations,
    // whose foreign key takes a key-share lock of the payment, and `for update` would wait for it while the credit
    // note waits for the invoice. The deadlock is a test in refunds.test.ts.
    await tx.$executeRaw`select 1 from payment where id = ${refund.paymentId}::uuid for no key update`;
    await tx.$executeRaw`select 1 from refund where id = ${refundId}::uuid for update`;
    const current = await tx.refund.findUniqueOrThrow({ where: { id: refundId } });
    // Another worker saved the same answer first.
    if (current.providerRef || current.settledAt || current.failedAt) return;
    const now = new Date();
    await tx.refund.update({
      where: { id: refundId },
      data: { provider: provider.name, providerRef: answer.ref, ...(answer.status === "failed" ? { failedAt: now } : {}), updatedAt: now, version: { increment: 1 } },
    });
    const scope: CommandScope = { tx, tenantId, actor: { type: "system", id: null }, requestId: event.id, now, can: () => true };
    if (answer.status === "succeeded") await settleRefund(scope, refundId);
    if (answer.status === "failed") await releaseRefundMoney(scope, refundId);
    if (answer.status === "failed") {
      log.warn("Refund failed at the payment provider", { tenantId, refundId, reason: answer.failureReason ?? null });
      await tellRefundFailed(scope, refund);
    }
  });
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
