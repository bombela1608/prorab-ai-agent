import { unsubscribe, unsubscribePage } from "@/modules/messages";
import { withRequestId } from "@/platform/request";

// The unsubscribe link of reminder emails on the host of a company (PILOT-B8). See src/modules/messages/unsubscribe.ts.

type Params = { params: Promise<{ token: string }> };

export const GET = withRequestId(async (request: Request, { params }: Params) => unsubscribePage(request, (await params).token));

export const POST = withRequestId(async (request: Request, { params }: Params) => unsubscribe(request, (await params).token));
