import { mockSignIn } from "@/mocks/auth";
import { signIn } from "@/modules/identity/sign-in";
import { authRoute } from "@/platform/auth/routes";

/** POST /auth/sign-in: signs in with email and password. */
export const POST = authRoute((body, { device }) => mockSignIn(body, device), signIn);
