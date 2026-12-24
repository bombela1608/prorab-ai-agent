import { portalAuthRoute } from "@/modules/portal/http";
import { confirmSignIn } from "@/modules/portal/sign-in";

// `POST /auth/magic-link/confirm` on the host of a company: signs a customer in with the link or the code (PILOT-B7).
export const POST = portalAuthRoute((body, request) => confirmSignIn(body, request));
