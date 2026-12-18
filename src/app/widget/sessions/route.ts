import { startWidgetSession } from "@/modules/conversations/widget";
import { withRequestId } from "@/platform/request";

/** POST /widget/sessions: a token for a visitor of the chat. PILOT-B1. */
export const POST = withRequestId((request: Request) => startWidgetSession(request));
