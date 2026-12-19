import { v7, validate, version } from "uuid";
import { AppError } from "./errors";

/** Returns a new id: a UUID of version 7, so ids sort by the time they were made. */
export function newId(): string {
  return v7();
}

/** Returns true if the value is a UUID of any version. */
export function isUuid(value: string): boolean {
  return validate(value);
}

/** Returns true if the value is a UUID of version 7. */
export function isUuidV7(value: string): boolean {
  return validate(value) && version(value) === 7;
}

/**
 * Refuses with VALIDATION any id of a filter that is not a UUID. The columns are UUIDs, and the database answers
 * anything else as an internal error. Empty values are no filter and pass.
 */
export function checkFilterIds(...values: unknown[]): void {
  for (const value of values) {
    if (value != null && value !== "" && (typeof value !== "string" || !isUuid(value))) throw new AppError("VALIDATION", "An id of the filter is not valid.");
  }
}
