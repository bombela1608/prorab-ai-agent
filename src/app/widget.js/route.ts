import { widgetScript } from "@/modules/conversations/frame";
import { withRequestId } from "@/platform/request";

/** GET /widget.js: the button that the page of a company loads. PILOT-F1. */
export const GET = withRequestId((request: Request) => widgetScript(request));
