import type { TopLevelCode } from "@/platform/errors";

/** What a page does with a top-level error of its operation. */
export type PageFailure = "sign-in" | "not-found" | "report" | "refuse";

/**
 * UNAUTHENTICATED opens sign-in; NOT_FOUND and FORBIDDEN show "not found"; INTERNAL is reported and shows the error
 * page with a reference; any other code, such as RATE_LIMITED, shows the error page with its own text, unreported (#142).
 */
export function pageFailure(code: TopLevelCode): PageFailure {
  if (code === "UNAUTHENTICATED") return "sign-in";
  if (code === "NOT_FOUND" || code === "FORBIDDEN") return "not-found";
  return code === "INTERNAL" ? "report" : "refuse";
}
