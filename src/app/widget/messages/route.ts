import { listWidgetMessages, sendWidgetMessage } from "@/modules/conversations/widget";
import { withRequestId } from "@/platform/request";

/** GET /widget/messages: the messages of the visitor's conversation. PILOT-B1. */
export const GET = withRequestId((request: Request) => listWidgetMessages(request));

/** POST /widget/messages: a message of the visitor. PILOT-B1. */
export const POST = withRequestId((request: Request) => sendWidgetMessage(request));
