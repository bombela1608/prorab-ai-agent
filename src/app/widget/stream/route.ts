import { streamWidget } from "@/modules/conversations/widget";
import { withRequestId } from "@/platform/request";

/** GET /widget/stream: the ids of new messages as server-sent events. PILOT-B1. */
export const GET = withRequestId((request: Request) => streamWidget(request));
