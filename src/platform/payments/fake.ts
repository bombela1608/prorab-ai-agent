import { randomUUID } from "node:crypto";
import { PaymentProviderUnavailableError, type PaymentProvider, type RefundAnswer, type RefundRequest } from "./types";

/** A refund that the fake made. */
export interface FakeRefund extends RefundRequest {
  ref: string;
  status: RefundAnswer["status"];
}

/** The fake provider, with what tests need to see and to steer. */
export interface FakePaymentProvider extends PaymentProvider {
  /** Every refund made, once per idempotency key, in order. */
  readonly refunds: readonly FakeRefund[];
  /** A card payment at the provider, so refunds of it are checked against its amount. */
  charge(paymentRef: string, amount: bigint): void;
  /** The next new refund answers so, once. `down` throws PaymentProviderUnavailableError, `lost` makes the refund and then throws. */
  next(outcome: "pending" | "failed" | "down" | "lost"): void;
}

/**
 * A provider in memory. Like the real one it makes one refund per idempotency key, and refuses to give back more than
 * was charged. Refunds of a payment it was not told of are accepted.
 */
export function createFakePaymentProvider(): FakePaymentProvider {
  const refunds: FakeRefund[] = [];
  const charged = new Map<string, bigint>();
  const outcomes: ("pending" | "failed" | "down" | "lost")[] = [];
  return {
    name: "fake",
    refunds,
    charge(paymentRef, amount) {
      charged.set(paymentRef, amount);
    },
    next(outcome) {
      outcomes.push(outcome);
    },
    async refund(request) {
      const known = refunds.find((refund) => refund.idempotencyKey === request.idempotencyKey);
      if (known) return answerOf(known);
      const outcome = outcomes.shift();
      if (outcome === "down") throw new PaymentProviderUnavailableError();
      const given = refunds.filter((refund) => refund.paymentRef === request.paymentRef && refund.status !== "failed").reduce((sum, refund) => sum + refund.amount, BigInt(0));
      const limit = charged.get(request.paymentRef);
      const tooMuch = limit !== undefined && given + request.amount > limit;
      const status = tooMuch || outcome === "failed" ? "failed" : outcome === "pending" ? "pending" : "succeeded";
      const refund: FakeRefund = { ...request, ref: `re_fake_${randomUUID()}`, status };
      refunds.push(refund);
      if (outcome === "lost") throw new PaymentProviderUnavailableError();
      return answerOf(refund);
    },
  };
}

function answerOf(refund: FakeRefund): RefundAnswer {
  return refund.status === "failed" ? { ref: refund.ref, status: "failed", failureReason: "charge_exceeded" } : { ref: refund.ref, status: refund.status };
}
