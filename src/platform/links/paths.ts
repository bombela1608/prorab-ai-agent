// The paths of customer links, without any other module, so that the log writer and next.config.ts can read them
// (PILOT-B4). Signing and opening links is in ./index.ts.

/** The kinds of links: `q` a quote, `i` an invoice, `v` a visit. PILOT-B8 adds `unsubscribe`. */
export const LINK_KINDS = ["q", "i", "v"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

/** The policy of link pages: the token never leaves in a Referer header (decided). */
export const LINK_REFERRER_POLICY = "no-referrer";

/** The link pages as a source of next.config.ts headers: `/<kind>/<token>`. */
export const LINK_PAGES_SOURCE = `/:kind(${LINK_KINDS.join("|")})/:token`;

/** A path of a link page: a kind, then a token of two base64url parts. */
const LINK_PATH = new RegExp(`/(${LINK_KINDS.join("|")})/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+`, "g");

/** The last part of the path to which the forms of a link page send the answer of the customer, such as /q/<token>/answer. */
export const LINK_ANSWER_PATH = "answer";

/**
 * The link paths that have a page on the host of a company, and the path of its answers: the quote (PILOT-F4.5).
 * src/proxy.ts sends them to their routes under /portal. The invoice and the visit get theirs with their stories.
 */
export const LINK_PAGE_PATH = new RegExp(`^/q/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+(/${LINK_ANSWER_PATH})?$`);

/** The text with the token of every link path taken out, for log lines (decided). */
export function withoutLinkToken(text: string): string {
  return text.replace(LINK_PATH, "/$1/[token]");
}
