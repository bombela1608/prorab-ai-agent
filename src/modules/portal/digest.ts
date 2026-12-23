import { createHmac, timingSafeEqual } from "node:crypto";
import { linkKeys } from "@/platform/links";

// The stored form of the short secrets of a customer's sign-in: the code of 6 digits and the mark of the browser. A plain
// SHA-256 of 6 digits is reversed in milliseconds, so a copy of the database would give a live code (review of #662).
// An HMAC with a key of LINK_SIGNING_KEYS, which no table holds, cannot be reversed without the key. The stored text
// names its key, so a code made before a change of keys still works for its 15 minutes.

/** The stored form `<key id>:<hex>` of a code or a browser mark, made with the signing key. */
export function keyedDigest(value: string, keys = linkKeys()): string {
  const [key] = keys;
  // The platform needs LINK_SIGNING_KEYS for the links of PILOT-B4 too; without it no sign-in can work.
  if (!key) throw new Error("LINK_SIGNING_KEYS is missing, so no sign-in code can be stored.");
  return `${key.id}:${createHmac("sha256", key.secret).update(value).digest("hex")}`;
}

/** Whether a stored digest is the one of this value, with the key it names. False for an unknown key. */
export function digestMatches(stored: string | null, value: string, keys = linkKeys()): boolean {
  if (!stored) return false;
  const at = stored.indexOf(":");
  const key = keys.find((candidate) => candidate.id === stored.slice(0, at));
  if (at < 0 || !key) return false;
  const expected = Buffer.from(`${key.id}:${createHmac("sha256", key.secret).update(value).digest("hex")}`);
  const actual = Buffer.from(stored);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
