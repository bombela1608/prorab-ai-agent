import type { CommandScope } from "@/platform/commands";
import { eventBus, type DomainEvent } from "@/platform/events";
import { newId } from "@/platform/ids";
import { log } from "@/platform/log";
import { PROBLEM_TYPE } from "@/platform/request";
import { paymentProvider, paymentProviderFor, type DisputeState, type ProviderMessage } from "@/platform/payments";
import { asSystem, withTenant } from "@/platform/tenancy";
import { mustTransition, PAYMENT } from "@/platform/transitions";
import { applyRefundAnswer } from "./refunds";
import { REFUNDABLE_PAYMENT_STATUSES } from "./rules";

// Messages of the payment provider (PILOT-B5). /hooks/stripe checks the signature, finds the company by the account in
// the message, stores the message once per id and answers at once. The worker handles it: it asks the provider for the
// current state of the refund or dispute and applies that, so messages that come twice, late or in the wrong order give
// the same result.

/** Asks the worker to handle a stored message of the provider. */
export const PROVIDER_MESSAGE_RECEIVED = "inbound_event.received";
/** `inbound_event.source` of the messages of the payment provider, and `integration_provider.key` of its connections. */
export const PAYMENT_MESSAGE_SOURCE = "stripe";
/** A message is a few kilobytes; a bigger body is no message of the provider and is not read. */
export const PROVIDER_MESSAGE_MAX_BYTES = 256 * 1024;
const DISCONNECTED = "disconnected";
const DISPUTED = "disputed";
const BAD_REQUEST = 400;
const UNAUTHENTICATED = 401;

/** The answer to a message that is stored, a repeat or of no company: Accepted in docs/api/openapi.yaml. */
const received = () => Response.json({ received: true });
/** A refused message, as a problem of docs/api/README.md. */
const refused = (status: number, code: string, title: string) =>
  new Response(JSON.stringify({ type: "about:blank", title, status, code }), { status, headers: { "content-type": PROBLEM_TYPE } });
const tooLarge = () => refused(BAD_REQUEST, "VALIDATION", "The message is too large.");

/**
 * POST /hooks/stripe. A message without a valid signature is refused with 401 and not stored. A message of an account
 * that no company has connected is answered with 200 and dropped, so the provider does not send it again for days. The
 * same message again is stored once and handled once.
 * Cost: one HMAC; one query as app_system; one transaction with one insert and one event.
 */
export async function receiveProviderMessage(request: Request): Promise<Response> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > PROVIDER_MESSAGE_MAX_BYTES) return tooLarge();
  const body = await request.text();
  if (Buffer.byteLength(body) > PROVIDER_MESSAGE_MAX_BYTES) return tooLarge();
  const message = paymentProvider().readMessage(body, request.headers, new Date());
  if (!message) return refused(UNAUTHENTICATED, "UNAUTHENTICATED", "The signature is missing, wrong or too old.");
  if (message.accountRef === null) return received();
  const accountRef = message.accountRef;
  const connection = await asSystem((tx) =>
    tx.integrationConnection.findFirst({
      where: { externalAccountId: accountRef, status: { not: DISCONNECTED }, provider: { key: PAYMENT_MESSAGE_SOURCE } },
      select: { id: true, tenantId: true },
    }),
  );
  if (!connection) {
    log.warn("Message of the payment provider for an account that no company has", { accountRef, messageId: message.id });
    return received();
  }
  await withTenant(connection.tenantId, async (tx) => {
    const id = newId();
    const now = new Date();
    const stored = await tx.inboundEvent.createMany({
      data: [{ id, tenantId: connection.tenantId, connectionId: connection.id, source: PAYMENT_MESSAGE_SOURCE, providerEventId: message.id, payload: { ...message }, createdAt: now, updatedAt: now }],
      skipDuplicates: true,
    });
    if (stored.count === 0) return;
    await eventBus().publish(tx, { id: newId(), type: PROVIDER_MESSAGE_RECEIVED, tenantId: connection.tenantId, occurredAt: now, entity: { type: "inbound_event", id }, data: {} });
  });
  return received();
}

/**
 * Handles a stored message of the provider. Asks the provider for the current state of what it is about and applies
 * it, then marks the message handled. When the provider cannot be reached the error goes up and the bus tries again.
 * Cost: one read, one request to the provider, one transaction.
 */
export async function handleProviderMessage(event: DomainEvent): Promise<void> {
  const { tenantId } = event;
  const stored = await withTenant(tenantId, (tx) => tx.inboundEvent.findUnique({ where: { id: event.entity.id } }));
  if (!stored || stored.processedAt) return;
  const message = stored.payload as unknown as ProviderMessage;
  const provider = await paymentProviderFor(tenantId);
  const { subject } = message;
  const state =
    subject.kind === "refund"
      ? { kind: "refund" as const, answer: await provider.refundState(message.accountRef, subject.ref) }
      : subject.kind === "dispute"
        ? { kind: "dispute" as const, dispute: await provider.disputeState(message.accountRef, subject.ref) }
        : null;
  await withTenant(tenantId, async (tx) => {
    await tx.$executeRaw`select 1 from inbound_event where id = ${stored.id}::uuid for update`;
    const now = new Date();
    const scope: CommandScope = { tx, tenantId, actor: { type: "system", id: null }, requestId: event.id, now, can: () => true };
    let error: string | null = null;
    if (state?.kind === "refund") {
      const refund = await tx.refund.findFirst({ where: { provider: provider.name, providerRef: state.answer.ref }, select: { id: true } });
      // A refund whose answer was lost has no id of the provider yet; the worker that sends it again applies the same state.
      if (refund) await applyRefundAnswer(tx, { tenantId, requestId: event.id, refundId: refund.id, provider: provider.name, answer: state.answer });
      else error = "unknown_refund";
    }
    if (state?.kind === "dispute") error = await applyDispute(scope, provider.name, state.dispute);
    const done = await tx.inboundEvent.updateMany({ where: { id: stored.id, processedAt: null }, data: { processedAt: now, error, updatedAt: now, version: { increment: 1 } } });
    if (done.count === 0) return;
    if (error) log.warn("Message of the payment provider not applied", { tenantId, inboundEventId: stored.id, error });
  });
}

/**
 * Brings a payment to the state of its dispute at the provider. A dispute that ended before we saw it open is opened
 * first, so the history holds both. Stores the reason and the last day for an answer. Returns an error word when the
 * payment is unknown. Locks the payment as refundPayment does.
 */
async function applyDispute(scope: CommandScope, providerName: string, dispute: DisputeState): Promise<string | null> {
  const { tx, tenantId, now } = scope;
  const found = await tx.payment.findFirst({ where: { provider: providerName, providerRef: dispute.paymentRef }, select: { id: true } });
  if (!found) return "unknown_payment";
  const paymentId = found.id;
  await tx.$executeRaw`select 1 from payment where id = ${paymentId}::uuid for no key update`;
  await tx.payment.update({ where: { id: paymentId }, data: { disputeReason: dispute.reason, disputeDueAt: dispute.dueAt, updatedAt: now } });
  const status = async () => (await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, select: { status: true } })).status;
  if (REFUNDABLE_PAYMENT_STATUSES.includes(await status())) await mustTransition(scope, { workflow: PAYMENT, id: paymentId }, "dispute_opened");
  if (dispute.status === "open" || (await status()) !== DISPUTED) return null;
  if (dispute.status === "won") {
    await mustTransition(scope, { workflow: PAYMENT, id: paymentId }, "dispute_won");
    return null;
  }
  // The bank takes back what is left of the payment. A refund settled before or during the dispute gave part of it back
  // already; if the bank takes more, the customer has that part twice, and only a person can ask for it (review of #646).
  const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, select: { capturedAmount: true } });
  const refunded = (await tx.refund.aggregate({ where: { paymentId, settledAt: { not: null } }, _sum: { amount: true } }))._sum.amount ?? BigInt(0);
  if (dispute.amount > payment.capturedAmount - refunded)
    log.warn("Chargeback larger than what was left of the payment", { tenantId, paymentId, chargeback: String(dispute.amount), left: String(payment.capturedAmount - refunded) });
  await mustTransition(scope, { workflow: PAYMENT, id: paymentId }, "dispute_lost");
  return null;
}
