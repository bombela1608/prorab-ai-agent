import { saveWidgetContact } from "@/modules/conversations/widget";
import { withRequestId } from "@/platform/request";

/** POST /widget/contact: name, phone and email of the visitor. PILOT-B1. */
export const POST = withRequestId((request: Request) => saveWidgetContact(request));
