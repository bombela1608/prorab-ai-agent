import { askForPerson } from "@/modules/conversations/widget";
import { withRequestId } from "@/platform/request";

/** POST /widget/person: the visitor asks for a person. PILOT-B1. */
export const POST = withRequestId((request: Request) => askForPerson(request));
