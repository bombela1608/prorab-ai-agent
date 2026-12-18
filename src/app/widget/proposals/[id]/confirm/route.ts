import { laterPhase } from "@/modules/conversations/widget";
import { withRequestId } from "@/platform/request";

/** A widget path of a later story (PILOT-B3, PILOT-B8): 501 NOT_IMPLEMENTED until then. */
export const POST = withRequestId((request: Request) => laterPhase(request));
