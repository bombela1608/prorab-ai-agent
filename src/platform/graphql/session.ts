import type { RequestContext } from "@/platform/context";
import { AppError } from "@/platform/errors";
import type { GraphQLContext } from "./context";

/** Returns the signed-in person if they have the permission. Otherwise ends the request with UNAUTHENTICATED or FORBIDDEN. */
export function allowed(context: GraphQLContext, permission: string): RequestContext {
  if (!context.session) throw new AppError("UNAUTHENTICATED", "Sign in first.");
  if (!context.session.can(permission)) throw new AppError("FORBIDDEN", `The permission ${permission} is missing.`);
  return context.session;
}
