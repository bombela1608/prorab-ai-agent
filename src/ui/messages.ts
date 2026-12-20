import en from "@/messages/en.json";

// Texts of the pages. All text is in src/messages, with keys by page. See "Text and formats" in docs/ui/README.md.

type Leaves<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${Prefix}${K}` : Leaves<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

/** Every key of the message files, such as `employees.title`. */
export type MessageKey = Leaves<typeof en>;

type Values = Record<string, string | number>;

function lookup(key: string): string | undefined {
  let node: unknown = en;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

function fill(text: string, values?: Values): string {
  return values ? text.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match)) : text;
}

/** The text of a key, with `{name}` replaced by the values. */
export function t(key: MessageKey, values?: Values): string {
  return fill(lookup(key) ?? key, values);
}

/** True if the message files have this key. Used for keys that come from the API, such as reasons. */
export function hasMessage(key: string): key is MessageKey {
  return lookup(key) !== undefined;
}

/** The reason the API gives for any wrong value. Its own message says which, so it comes before the general text (#258). */
const CATCH_ALL_REASON = "invalid";

/** A `{name}` left in a text after its values are filled in. */
const UNFILLED = /\{\w+\}/;

/**
 * The text of an API reason, such as `errors.version_old`, or the fallback when there is none yet. A text that names a
 * value the answer does not give, such as the limit in `{hours}`, gives the fallback too, so no `{hours}` is shown.
 */
export function reasonText(reason: string | null | undefined, fallback: string, values?: Values): string {
  if (reason === CATCH_ALL_REASON && fallback) return fallback;
  const key = `errors.${reason}`;
  if (!reason || !hasMessage(key)) return fallback;
  const text = t(key, values);
  return UNFILLED.test(text) && fallback ? fallback : text;
}
