import { mockResetPassword } from "@/mocks/auth";
import { resetPassword } from "@/modules/identity/sign-in";
import { authRoute } from "@/platform/auth/routes";

/** POST /auth/password/reset: sets the new password of the link, ends all sessions and signs in on this device. */
export const POST = authRoute((body, { device }) => mockResetPassword(body, device), resetPassword);
