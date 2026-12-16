/** Top-level codes of the API. See docs/api/README.md#graphql-conventions. */
export type TopLevelCode =
  | "UNAUTHENTICATED"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "VALIDATION"
  | "RATE_LIMITED"
  | "NOT_IMPLEMENTED"
  | "INTERNAL";

/** Codes of expected failures, returned in `errors` of a payload. */
export type UserErrorCode =
  | "VALIDATION"
  | "INVALID_TRANSITION"
  | "GUARD_FAILED"
  | "CONFLICT"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "LIMIT_REACHED"
  | "RATE_LIMITED"
  | "APPROVAL_REQUIRED"
  | "READ_ONLY";

/** An expected failure that a person can cause. It is returned as a result, never thrown. */
export interface UserError {
  code: UserErrorCode;
  /** Stable word, such as `time_taken`. Pages take the text for it from the message files. */
  reason?: string;
  /** English text for logs and API users. */
  message: string;
  field?: string[];
  details?: Record<string, unknown>;
}

/**
 * A failure that ends the request with a top-level error.
 * Code compares it by `code`, never by `message`.
 */
export class AppError extends Error {
  readonly code: TopLevelCode;

  constructor(code: TopLevelCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "AppError";
    this.code = code;
  }
}

/** Returns true if the value is an AppError with the given code. */
export function isAppError(value: unknown, code?: TopLevelCode): value is AppError {
  return value instanceof AppError && (code === undefined || value.code === code);
}

export function notImplemented(operation: string): AppError {
  return new AppError("NOT_IMPLEMENTED", `${operation} is not built yet.`);
}
