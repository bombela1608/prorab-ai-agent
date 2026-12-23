import { config } from "@/platform/config";
import { isDemoCompany } from "@/platform/demo";
import { createFakePaymentProvider, type FakePaymentProvider } from "./fake";
import { PaymentProviderUnavailableError, type PaymentProvider } from "./types";

// Card payments of customers to the company's own account at the provider (PILOT-B5). See docs/architecture.md#interfaces.
// Part 1 needs only refunds; the payment page and the messages of the provider follow with the adapter `stripe`.

/** The provider of a process without PAYMENTS_ADAPTER: every request waits, as if the provider were down. */
function createMissingPaymentProvider(): PaymentProvider {
  return {
    name: "none",
    async refund() {
      throw new PaymentProviderUnavailableError();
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

export { createFakePaymentProvider, type FakePaymentProvider };
export { PaymentProviderUnavailableError, type PaymentProvider, type RefundAnswer, type RefundRequest } from "./types";
