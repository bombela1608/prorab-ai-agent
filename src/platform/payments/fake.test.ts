import { describe, expect, it } from "vitest";
import { paymentProviderContract } from "./contract";
import { createFakePaymentProvider } from "./fake";
import { PaymentProviderUnavailableError } from "./types";

paymentProviderContract("fake", () => {
  const provider = createFakePaymentProvider();
  let count = 0;
  return {
    provider,
    async charge(amount) {
      count += 1;
      provider.charge(`pi_fake_${count}`, amount);
      return `pi_fake_${count}`;
    },
    broken() {
      const down = createFakePaymentProvider();
      down.next("down");
      return down;
    },
  };
});

describe("fake PaymentProvider", () => {
  it("keeps a refund whose answer was lost, and returns it when the same key comes again", async () => {
    const provider = createFakePaymentProvider();
    provider.next("lost");
    const request = { accountRef: null, paymentRef: "pi_1", amount: BigInt(300), currency: "USD", idempotencyKey: "6f1c7c3e-0000-4000-8000-000000000010" };
    await expect(provider.refund(request)).rejects.toBeInstanceOf(PaymentProviderUnavailableError);
    const answer = await provider.refund(request);
    expect(answer.status).toBe("succeeded");
    expect(provider.refunds).toHaveLength(1);
  });
});
