import { portalAuthRoute } from "@/modules/portal/http";
import { requestSignIn } from "@/modules/portal/sign-in";

// `POST /auth/magic-link` on the host of a company: a link and a code for a customer (PILOT-B7). 404 on other hosts.
export const POST = portalAuthRoute((body, request) => requestSignIn(body, request));
