import { config } from "@/platform/config";
import { isDemoCompany } from "@/platform/demo";
import { createFakePaymentProvider, type FakePaymentProvider } from "./fake";
import { PaymentProviderUnavailableError, type PaymentProvider } from "./types";

// Card payments of customers to the company's own account at the provider (PILOT-B5). See docs/architecture.md#interfaces.
// Refunds and the messages of the provider work with the fake; the payment page follows with the adapter `stripe`.

/** The provider of a process without PAYMENTS_ADAPTER: every request waits, as if the provider were down. */
function createMissingPaymentProvider(): PaymentProvider {
  return {
    name: "none",
    async refund() {
      throw new PaymentProviderUnavailableError();
    },
    async refundState() {
      throw new PaymentProviderUnavailableError();
    },
    async disputeState() {
      throw new PaymentProviderUnavailableError();
    },
    // Without an adapter there is no key to check a signature with, so every message is refused.
    readMessage() {
      return null;
    },
  };
}

let current: PaymentProvider | undefined;

/** Returns the provider that PAYMENTS_ADAPTER selects. */
export function paymentProvider(): PaymentProvider {
  current ??= config().PAYMENTS_ADAPTER === "fake" ? createFakePaymentProvider() : createMissingPaymentProvider();
  return current;
}

/** Tests set the provider of the process, such as a fake they inspect. Null goes back to the setting. */
export function setPaymentProvider(provider: PaymentProvider | null): void {
  current = provider ?? undefined;
}

let demo: FakePaymentProvider | undefined;

/** The provider for a company: the fake for a copy of the demo company (PILOT-B11), else that of PAYMENTS_ADAPTER. */
export async function paymentProviderFor(tenantId: string): Promise<PaymentProvider> {
  if (!(await isDemoCompany(tenantId))) return paymentProvider();
  demo ??= createFakePaymentProvider();
  return demo;
}

export { createFakePaymentProvider, FAKE_SIGNATURE_HEADER, type FakeMessage, type FakePaymentProvider } from "./fake";
export { PaymentProviderUnavailableError, type DisputeState, type PaymentProvider, type ProviderMessage, type RefundAnswer, type RefundRequest } from "./types";
