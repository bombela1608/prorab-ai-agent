import { reasonText, t } from "../messages";

// What a change can end in, and what the person sees for it. See "Changing data" in docs/ui/README.md.

/** The reason of CONFLICT when an idempotency key comes again with other input, as src/platform/commands answers. */
export const KEY_REUSED = "key_reused";

/** An expected failure from `errors` of a payload. */
export interface UserErrorShape {
  code: string;
  reason?: string | null;
  message: string;
  field?: readonly string[] | null;
  details?: unknown;
}

export type Outcome<Value> =
  | { kind: "ok"; value: Value }
  /** The payload refused the change. `current` is the record of the payload, such as the newer version for `version_old`. */
  | { kind: "refused"; errors: UserErrorShape[]; current: unknown }
  /** A top-level error, such as UNAUTHENTICATED or INTERNAL. */
  | { kind: "failed"; code: string; message: string; requestId: string | null }
  /** The request did not reach the server. */
  | { kind: "offline" };

interface GraphQLErrorLike {
  message: string;
  extensions?: Record<string, unknown>;
}

/** The parts of an urql result that matter here. */
export interface ResultLike {
  data?: unknown;
  error?: { networkError?: Error; graphQLErrors: GraphQLErrorLike[] };
}

/** Reads the payload `field` of a mutation result, such as `employeeSave`, into an outcome. */
export function outcomeOf<Value>(result: ResultLike, field: string): Outcome<Value> {
  const first = result.error?.graphQLErrors[0];
  if (first) {
    return {
      kind: "failed",
      code: typeof first.extensions?.code === "string" ? first.extensions.code : "INTERNAL",
      message: first.message,
      requestId: typeof first.extensions?.requestId === "string" ? first.extensions.requestId : null,
    };
  }
  if (result.error?.networkError) return { kind: "offline" };
  const payload = (result.data as Record<string, Record<string, unknown>> | undefined)?.[field];
  if (!payload) return { kind: "failed", code: "INTERNAL", message: "Empty answer", requestId: null };
  const recordKey = Object.keys(payload).find((key) => key !== "errors" && key !== "__typename");
  const record = recordKey ? payload[recordKey] : null;
  const errors = (payload.errors as UserErrorShape[] | undefined) ?? [];
  return errors.length > 0 ? { kind: "refused", errors, current: record } : { kind: "ok", value: record as Value };
}

/**
 * The form field of an API field path, without the argument `input`: `fullName` of `["input", "fullName"]`,
 * `address.city` of `["input", "address", "city"]`.
 */
export function fieldName(field: readonly string[] | null | undefined): string | null {
  if (!field || field.length === 0) return null;
  const path = field[0] === "input" ? field.slice(1) : field;
  return path.length > 0 ? path.join(".") : null;
}

/** True if the form has this field, or a field that holds it, such as `businessHours` for `businessHours.weekly.mon.0.from`. */
function knownField(name: string | null, known: ReadonlySet<string>): name is string {
  return name !== null && (known.has(name) || known.has(name.split(".")[0]));
}

export type Failure =
  /** Messages at the fields; the form shows them there. `others` are the texts of errors that no field of the form shows (#172). */
  | { kind: "fields"; errors: { name: string; text: string }[]; others?: string[] }
  /** `version_old`: both values and a choice. */
  | { kind: "conflict"; current: unknown }
  /** A text. `reload` asks to load the record again; `retry` offers to try again with the same key. */
  | { kind: "message"; text: string; reload?: boolean; retry?: boolean; notFound?: boolean; reference?: string | null }
  /** Sign-in opens and leads back here. */
  | { kind: "signIn" };

/** The values of `details` for the text of a reason, such as the minutes of `travel_time`. Lists become words. */
export function detailValues(details: unknown): Record<string, string | number> | undefined {
  if (!details || typeof details !== "object") return undefined;
  return Object.fromEntries(
    Object.entries(details as Record<string, unknown>).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.join(", ") : typeof value === "number" ? value : String(value),
    ]),
  );
}

/** Decides what the person sees for a failed change. */
export function describeFailure(outcome: Exclude<Outcome<unknown>, { kind: "ok" }>, knownFields: ReadonlySet<string> = new Set()): Failure {
  if (outcome.kind === "offline") return { kind: "message", text: t("errors.offline"), retry: true };
  if (outcome.kind === "failed") {
    switch (outcome.code) {
      case "UNAUTHENTICATED":
        return { kind: "signIn" };
      case "NOT_FOUND":
        return { kind: "message", text: t("errors.notFound"), notFound: true };
      case "FORBIDDEN":
        return { kind: "message", text: t("errors.forbidden") };
      case "RATE_LIMITED":
        return { kind: "message", text: t("errors.rateLimited"), retry: true };
      case "VALIDATION":
        return { kind: "message", text: outcome.message || t("errors.unknown"), reference: outcome.requestId };
      default:
        return { kind: "message", text: t("errors.internal"), retry: true, reference: outcome.requestId };
    }
  }

  const [first] = outcome.errors;
  const atField = (error: UserErrorShape) => error.code === "VALIDATION" && knownField(fieldName(error.field), knownFields);
  const textOf = (error: UserErrorShape) => reasonText(error.reason, error.message, detailValues(error.details));
  const fields = outcome.errors.filter(atField).map((error) => ({ name: fieldName(error.field)!, text: textOf(error) }));
  if (fields.length > 0) {
    // The other errors of the same answer are shown with them, not only after the next save (#172).
    const others = [...new Set(outcome.errors.filter((error) => !atField(error)).map(textOf))];
    return others.length > 0 ? { kind: "fields", errors: fields, others } : { kind: "fields", errors: fields };
  }

  const text = reasonText(first.reason, first.message, detailValues(first.details));
  switch (first.code) {
    case "CONFLICT":
      if (first.reason === "version_old" && outcome.current) return { kind: "conflict", current: outcome.current };
      // The key of this attempt saved other values before, whose answer was lost: the record is loaded again (#172).
      if (first.reason === KEY_REUSED) return { kind: "message", text, reload: true };
      return { kind: "message", text };
    case "INVALID_TRANSITION":
    case "GUARD_FAILED":
      return { kind: "message", text, reload: true };
    case "NOT_FOUND":
      return { kind: "message", text: t("errors.notFound"), notFound: true };
    case "APPROVAL_REQUIRED":
      return { kind: "message", text: reasonText(first.reason, t("errors.approvalRequired")) };
    case "LIMIT_REACHED":
      return { kind: "message", text: t("errors.limitReached") };
    case "READ_ONLY":
      // The reason says which: the demo, a suspended or a closing company.
      return { kind: "message", text: reasonText(first.reason, t("errors.readOnly")) };
    case "FORBIDDEN":
      return { kind: "message", text: reasonText(first.reason, t("errors.forbidden")) };
    case "RATE_LIMITED":
      // A reason such as too_many_attempts names the wait; trying again at once would not help then.
      return first.reason ? { kind: "message", text } : { kind: "message", text: t("errors.rateLimited"), retry: true };
    default:
      return { kind: "message", text };
  }
}
