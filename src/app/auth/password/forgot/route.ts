import { mockForgotPassword } from "@/mocks/auth";
import { authRoute } from "@/platform/auth/routes";

/** POST /auth/password/forgot: sends the link to set a new password. Always 202, for known and unknown emails. */
export const POST = authRoute((body) => mockForgotPassword(body));
