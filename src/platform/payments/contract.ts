import { describe, expect, it } from "vitest";
import { PaymentProviderUnavailableError, type PaymentProvider } from "./types";

export interface PaymentProviderHarness {
  provider: PaymentProvider;
  /** A card payment of this amount at the provider, in the test mode of the provider. Returns its id there. */
  charge(amount: bigint): Promise<string>;
  /** A provider that cannot be reached. */
  broken(): PaymentProvider;
}

const request = (paymentRef: string, amount: bigint, idempotencyKey: string) => ({ accountRef: null, paymentRef, amount, currency: "USD", idempotencyKey });

/** Tests that every PaymentProvider adapter must pass. */
export function paymentProviderContract(name: string, harness: () => PaymentProviderHarness) {
  describe(`PaymentProvider contract: ${name}`, () => {
    it("makes one refund per idempotency key, also when the same request comes again", async () => {
      const { provider, charge } = harness();
      const payment = await charge(BigInt(10_000));
      const first = await provider.refund(request(payment, BigInt(4_000), "6f1c7c3e-0000-4000-8000-000000000001"));
      const again = await provider.refund(request(payment, BigInt(4_000), "6f1c7c3e-0000-4000-8000-000000000001"));
      expect(first.status).toBe("succeeded");
      expect(again).toEqual(first);
      // A second refund with its own key is a refund of its own: 4,000 + 6,000 is the whole payment.
      const second = await provider.refund(request(payment, BigInt(6_000), "6f1c7c3e-0000-4000-8000-000000000002"));
      expect(second.status).toBe("succeeded");
      expect(second.ref).not.toBe(first.ref);
    });

    it("refuses to give back more than was charged", async () => {
      const { provider, charge } = harness();
      const payment = await charge(BigInt(5_000));
      const answer = await provider.refund(request(payment, BigInt(5_001), "6f1c7c3e-0000-4000-8000-000000000003"));
      expect(answer.status).toBe("failed");
      expect(answer.failureReason).toBeTruthy();
    });

    it("reports a provider that cannot be reached with PaymentProviderUnavailableError", async () => {
      const failure = await harness().broken().refund(request("pi_none", BigInt(100), "6f1c7c3e-0000-4000-8000-000000000004")).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(PaymentProviderUnavailableError);
    });
  });
}
