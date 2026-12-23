// The paths of customer links, without any other module, so that the log writer and next.config.ts can read them
// (PILOT-B4). Signing and opening links is in ./index.ts.

/** The kinds of links: `q` a quote, `i` an invoice, `v` a visit, and `unsubscribe` of a customer (PILOT-B8). */
export const LINK_KINDS = ["q", "i", "v", "unsubscribe"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

/** The policy of link pages: the token never leaves in a Referer header (decided). */
export const LINK_REFERRER_POLICY = "no-referrer";

/** The link pages as a source of next.config.ts headers: `/<kind>/<token>`. */
export const LINK_PAGES_SOURCE = `/:kind(${LINK_KINDS.join("|")})/:token`;

/** A path of a link page: a kind, then a token of two base64url parts. */
const LINK_PATH = new RegExp(`/(${LINK_KINDS.join("|")})/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+`, "g");

/** The text with the token of every link path taken out, for log lines (decided). */
export function withoutLinkToken(text: string): string {
  return text.replace(LINK_PATH, "/$1/[token]");
}
