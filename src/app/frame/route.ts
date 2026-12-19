import { chatFrame } from "@/modules/conversations/frame";
import { withRequestId } from "@/platform/request";

/** GET /frame: the chat page in the frame on widget.<platform>. PILOT-F1. */
export const GET = withRequestId((request: Request) => chatFrame(request));
