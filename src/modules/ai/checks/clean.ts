// The server cleans the text of an answer before a sentence is shown (PILOT-B3, docs/multi-tenancy.md#ai): no remote
// image, no HTML, and links only to our hosts and to the hostname of the company, because a link or an image could send
// data of the conversation to another address.

const MARKDOWN_IMAGE = /!\[[^\]]*\]\([^)]*\)/g;
const MARKDOWN_LINK = /\[([^\]]*)\]\(([^)\s]*)[^)]*\)/g;
const HTML_TAG = /<\/?[a-zA-Z][^>]*>/g;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;
/**
 * An address in plain text: with a scheme, or starting with www. A bare domain such as "evil.example/?d=1" stays: the
 * chat makes only https:// addresses of our hosts clickable (widget/frame/links.ts, tested in chat.test.ts), so it is
 * text that no browser opens by itself (review of #685).
 */
const BARE_URL = /\b(?:https?:\/\/|www\.)[^\s<>()]+/gi;
/** Marks of Markdown that plain text does not show: bold, headings, code. */
const MARKDOWN_MARKS = /(\*\*|__|`+|^#{1,6}\s+)/gm;
/** Signs that may end an address in a sentence but are not part of it. */
const TRAILING = /[.,;:!?'"]+$/;

/** The host of an address, or null if it is not one. */
function hostOf(address: string): string | null {
  try {
    return new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Is the host one of the allowed hosts, or below one of them? */
export function hostAllowed(host: string, allowed: readonly string[]): boolean {
  return allowed.some((entry) => host === entry || host.endsWith(`.${entry}`));
}

/**
 * The text without Markdown images, HTML and links to other hosts. A Markdown link to an allowed host keeps its text
 * and its address; to another host only its text. A plain address of another host is removed.
 */
export function cleanText(text: string, allowedHosts: readonly string[]): string {
  const allowed = allowedHosts.map((host) => host.toLowerCase());
  const keep = (address: string) => {
    const host = hostOf(address);
    return host !== null && hostAllowed(host, allowed);
  };
  return text
    .replace(HTML_COMMENT, "")
    .replace(MARKDOWN_IMAGE, "")
    .replace(MARKDOWN_LINK, (_whole, label: string, address: string) => (keep(address) ? `${label} ${address}`.trim() : label))
    .replace(HTML_TAG, "")
    .replace(BARE_URL, (address) => {
      const end = TRAILING.exec(address)?.[0] ?? "";
      const bare = address.slice(0, address.length - end.length);
      return keep(bare) ? address : end;
    })
    .replace(MARKDOWN_MARKS, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
