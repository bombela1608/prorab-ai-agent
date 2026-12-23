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

/** Card payments of customers. See docs/architecture.md#interfaces. */
export interface PaymentProvider {
  /** The value of `payment.provider` and `refund.provider` for this provider. */
  readonly name: string;
  /**
   * Gives back money of a card payment, once per idempotency key. Throws PaymentProviderUnavailableError when the
   * provider cannot be reached or does not answer; the caller sends the same request again later.
   */
  refund(request: RefundRequest): Promise<RefundAnswer>;
}

/** Thrown when the provider cannot be reached, does not answer in time, or no adapter is set. */
export class PaymentProviderUnavailableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("The payment provider did not answer.", options);
    this.name = "PaymentProviderUnavailableError";
  }
}
