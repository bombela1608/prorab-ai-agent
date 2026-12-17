import { mockSignUp } from "@/mocks/auth";
import { authRoute } from "@/platform/auth/routes";

/** POST /auth/sign-up: creates a staff login and sends the link to confirm the email. */
export const POST = authRoute((body) => mockSignUp(body));
