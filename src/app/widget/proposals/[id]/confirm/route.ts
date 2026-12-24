import { confirmWidgetProposal } from "@/modules/conversations/widget";
import { withRequestId } from "@/platform/request";

/** POST /widget/proposals/{id}/confirm: the button of a booking card. PILOT-B3.6. */
export const POST = withRequestId(async (request: Request, context: { params: Promise<{ id: string }> }) => confirmWidgetProposal(request, (await context.params).id));
