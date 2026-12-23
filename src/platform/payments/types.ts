// Types of the PaymentProvider interface, apart from src/platform/payments/index.ts so the adapters need not import it.

/** A request to give back money of a card payment. */
export interface RefundRequest {
  /** The connected account of the company at the provider. */
  accountRef: string | null;
  /** The payment at the provider. */
  paymentRef: string;
  /** Minor units. */
  amount: bigint;
  currency: string;
  /**
   * The id of our refund. The provider makes one refund per key: the same request sent again, after a lost answer or
   * a restart, returns the first refund.
   */
  idempotencyKey: string;
}

/** What the provider says of a refund. `pending` is settled or failed later by a message of the provider. */
export interface RefundAnswer {
  ref: string;
  status: "succeeded" | "pending" | "failed";
  /** Why it failed, as a stable word of the provider. */
  failureReason?: string;
}

/** What a message of the provider is about. The worker reads the current state of that object from the provider. */
export type ProviderMessageSubject = { kind: "refund"; ref: string } | { kind: "dispute"; ref: string } | { kind: "other" };

/** A message of the provider whose signature was checked. */
export interface ProviderMessage {
  /** The id of the message at the provider. The same message sent again has the same id. */
  id: string;
  /** The connected account of the company that the message is about. Null for the platform's own account. */
  accountRef: string | null;
  /** The type of the message at the provider, kept for support. */
  type: string;
  subject: ProviderMessageSubject;
}

/** What the provider says of a dispute of a card payment, now. */
export interface DisputeState {
  ref: string;
  /** The payment at the provider that the dispute is about. */
  paymentRef: string;
  status: "open" | "won" | "lost";
  /** Minor units: what the bank of the customer asks back. */
  amount: bigint;
  /** Why the customer disputed, as a stable word of the provider. */
  reason: string;
  /** The last moment for an answer with evidence. Null when none is asked. */
  dueAt: Date | null;
}

/** Card payments of customers. See docs/architecture.md#interfaces. */
export interface PaymentProvider {
  /** The value of `payment.provider` and `refund.provider` for this provider. */
  readonly name: string;
  /**
   * Gives back money of a card payment, once per idempotency key. Throws PaymentProviderUnavailableError when the
   * provider cannot be reached or does not answer; the caller sends the same request again later.
   */
  refund(request: RefundRequest): Promise<RefundAnswer>;
  /** The current state of a refund at the provider. Throws PaymentProviderUnavailableError like `refund`. */
  refundState(accountRef: string | null, ref: string): Promise<RefundAnswer>;
  /** The current state of a dispute at the provider. Throws PaymentProviderUnavailableError like `refund`. */
  disputeState(accountRef: string | null, ref: string): Promise<DisputeState>;
  /**
   * Checks the signature of a message that the provider sent to /hooks/stripe and reads it. Returns null when the
   * signature is missing, wrong or too old, or the body is no message: such a message is refused and not stored. While a
   * key is rotated, Stripe sends several `v1=` signatures in one header; the adapter `stripe` accepts the message when
   * any of them is right.
   * Cost: no call; one HMAC.
   */
  readMessage(body: string, headers: Headers, now: Date): ProviderMessage | null;
}

/** Thrown when the provider cannot be reached, does not answer in time, or no adapter is set. */
export class PaymentProviderUnavailableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("The payment provider did not answer.", options);
    this.name = "PaymentProviderUnavailableError";
  }
}
