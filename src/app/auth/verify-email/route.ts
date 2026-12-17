import { mockVerifyEmail } from "@/mocks/auth";
import { verifyEmail } from "@/modules/identity/sign-in";
import { authRoute } from "@/platform/auth/routes";

/** POST /auth/verify-email: confirms the email of the link and signs the person in. */
export const POST = authRoute((body, { device }) => mockVerifyEmail(body, device), verifyEmail);
