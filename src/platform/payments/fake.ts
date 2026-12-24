import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { PaymentProviderUnavailableError, type DisputeState, type PaymentProvider, type ProviderMessage, type RefundAnswer, type RefundRequest } from "./types";

/** A refund that the fake made. */
export interface FakeRefund extends RefundRequest {
  ref: string;
  status: RefundAnswer["status"];
}

/** A signed message of the fake, as its route receives it. */
export interface FakeMessage {
  id: string;
  body: string;
  headers: Headers;
}

/** The fake provider, with what tests need to see and to steer. */
export interface FakePaymentProvider extends PaymentProvider {
  /** Every refund made, once per idempotency key, in order. */
  readonly refunds: readonly FakeRefund[];
  /** A card payment at the provider, so refunds of it are checked against its amount. */
  charge(paymentRef: string, amount: bigint): void;
  /** The next new refund answers so, once. `down` throws PaymentProviderUnavailableError, `lost` makes the refund and then throws. */
  next(outcome: "pending" | "failed" | "down" | "lost"): void;
  /** A pending refund settles or fails at the provider. Returns the message that the provider sends of it. */
  finishRefund(ref: string, status: "succeeded" | "failed", accountRef?: string | null): FakeMessage;
  /** The bank of the customer disputes a payment. Returns the message of the provider and the id of the dispute. */
  openDispute(dispute: Omit<DisputeState, "ref" | "status">, accountRef?: string | null): FakeMessage & { ref: string };
  /** A dispute ends. Returns the message of the provider. */
  endDispute(ref: string, status: "won" | "lost", accountRef?: string | null): FakeMessage;
  /** A message of the fake with any body, signed, for tests of the route. */
  sign(body: string, at?: Date): Headers;
}

/** The header of the signature, as `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`, like the provider's own. */
export const FAKE_SIGNATURE_HEADER = "fake-signature";
/** A message signed longer ago than this is refused, so a captured message cannot be played again later. Stripe's default. */
export const SIGNATURE_TOLERANCE_MS = 5 * 60_000;
const SECRET_BYTES = 32;
const MS_PER_SECOND = 1000;

const MESSAGE = z.object({
  id: z.string().min(1),
  account: z.string().nullable(),
  type: z.string().min(1),
  data: z.object({ object: z.object({ object: z.string(), id: z.string().min(1) }) }),
});

/**
 * A provider in memory. Like the real one it makes one refund per idempotency key, and refuses to give back more than
 * was charged. Refunds of a payment it was not told of are accepted. Its messages are signed with a key of its own,
 * made new for each fake, so only messages that the same fake made pass.
 */
export function createFakePaymentProvider(): FakePaymentProvider {
  const refunds: FakeRefund[] = [];
  const disputes = new Map<string, DisputeState>();
  const charged = new Map<string, bigint>();
  const outcomes: ("pending" | "failed" | "down" | "lost")[] = [];
  const secret = randomBytes(SECRET_BYTES);
  const hmac = (text: string) => createHmac("sha256", secret).update(text).digest("hex");
  const sign = (body: string, at = new Date()) => {
    const seconds = Math.floor(at.getTime() / MS_PER_SECOND);
    return new Headers({ "content-type": "application/json", [FAKE_SIGNATURE_HEADER]: `t=${seconds},v1=${hmac(`${seconds}.${body}`)}` });
  };
  const message = (type: string, object: "refund" | "dispute", ref: string, accountRef: string | null): FakeMessage => {
    const id = `evt_fake_${randomUUID()}`;
    const body = JSON.stringify({ id, account: accountRef, type, data: { object: { object, id: ref } } });
    return { id, body, headers: sign(body) };
  };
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
    async refundState(_accountRef, ref) {
      const refund = refunds.find((known) => known.ref === ref);
      if (!refund) throw new Error(`The fake made no refund ${ref}.`);
      return answerOf(refund);
    },
    async disputeState(_accountRef, ref) {
      const dispute = disputes.get(ref);
      if (!dispute) throw new Error(`The fake has no dispute ${ref}.`);
      return { ...dispute };
    },
    readMessage(body, headers, now) {
      const parts = new Map((headers.get(FAKE_SIGNATURE_HEADER) ?? "").split(",").map((part) => part.split("=", 2) as [string, string]));
      const seconds = Number(parts.get("t"));
      const given = parts.get("v1") ?? "";
      if (!Number.isInteger(seconds) || Math.abs(now.getTime() - seconds * MS_PER_SECOND) > SIGNATURE_TOLERANCE_MS) return null;
      const expected = Buffer.from(hmac(`${seconds}.${body}`));
      if (given.length !== expected.length || !timingSafeEqual(Buffer.from(given), expected)) return null;
      let json: unknown;
      try {
        json = JSON.parse(body);
      } catch {
        return null;
      }
      const parsed = MESSAGE.safeParse(json);
      if (!parsed.success) return null;
      const { id, account, type, data } = parsed.data;
      const kind = data.object.object;
      const subject: ProviderMessage["subject"] = kind === "refund" || kind === "dispute" ? { kind, ref: data.object.id } : { kind: "other" };
      return { id, accountRef: account, type, subject };
    },
    finishRefund(ref, status, accountRef = null) {
      const refund = refunds.find((known) => known.ref === ref);
      if (!refund) throw new Error(`The fake made no refund ${ref}.`);
      refund.status = status;
      return message(status === "failed" ? "refund.failed" : "refund.updated", "refund", ref, accountRef);
    },
    openDispute(dispute, accountRef = null) {
      const ref = `dp_fake_${randomUUID()}`;
      disputes.set(ref, { ...dispute, ref, status: "open" });
      return { ...message("charge.dispute.created", "dispute", ref, accountRef), ref };
    },
    endDispute(ref, status, accountRef = null) {
      const dispute = disputes.get(ref);
      if (!dispute) throw new Error(`The fake has no dispute ${ref}.`);
      dispute.status = status;
      return message("charge.dispute.closed", "dispute", ref, accountRef);
    },
    sign,
  };
}

function answerOf(refund: FakeRefund): RefundAnswer {
  return refund.status === "failed" ? { ref: refund.ref, status: "failed", failureReason: "charge_exceeded" } : { ref: refund.ref, status: refund.status };
}
