import { mockResendVerification } from "@/mocks/auth";
import { resendVerification } from "@/modules/identity/sign-in";
import { authRoute } from "@/platform/auth/routes";

/** POST /auth/verify-email/resend: sends the link to confirm the email again. Always 202. */
export const POST = authRoute((body) => mockResendVerification(body), resendVerification);
