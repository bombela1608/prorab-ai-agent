import { AppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";

// Pages of lists. See "Lists" in docs/api/README.md#graphql-conventions. One home for the sizes and the cursor, which
// every module used to repeat (#132).

/** Largest page of a list. */
export const MAX_PAGE = 100;
/** A page when `first` is not given. */
export const DEFAULT_PAGE = 50;

/** The rows of a page: `first` within 0 and `max`; the default page when `first` is missing or not a number. */
export function pageSize(first: unknown, max: number = MAX_PAGE): number {
  const wanted = first == null ? DEFAULT_PAGE : Number(first);
  if (!Number.isFinite(wanted)) return Math.min(DEFAULT_PAGE, max);
  return Math.min(Math.max(Math.trunc(wanted), 0), max);
}

/** The cursor `after`: the id of the last row of the page before, or null. Anything but a UUID is refused. */
export function pageCursor(after: unknown): string | null {
  if (after == null) return null;
  if (typeof after !== "string" || !isUuid(after)) throw new AppError("VALIDATION", "The cursor is not valid.");
  return after;
}
