import { receiveProviderMessage } from "@/modules/finance/provider-messages";
import { withRequestId } from "@/platform/request";

/** POST /hooks/stripe: the signed messages of the payment provider, for the accounts of all companies. PILOT-B5. */
export const POST = withRequestId((request: Request) => receiveProviderMessage(request));
