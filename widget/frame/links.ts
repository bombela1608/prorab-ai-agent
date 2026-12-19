// Text of a message as parts. Only https links to our hosts and to the hostname of the company can be clicked, as in the
// AI rules of docs/multi-tenancy.md#ai. Everything else stays text, and images are never loaded.

export type Part = { kind: "text"; text: string } | { kind: "link"; text: string; href: string };

const URL_IN_TEXT = /https:\/\/[^\s<>"']+/g;
/** Characters that end a sentence more often than they end a link. */
const TRAILING = /[.,;:!?)\]]+$/;

/** True if the host is one of ours, or that of the company, or below one of them. */
function allowed(host: string, hosts: string[]): boolean {
  return hosts.some((allowedHost) => host === allowedHost || host.endsWith(`.${allowedHost}`));
}

/** Splits the text of a message into text and links that may be clicked. */
export function messageParts(body: string, hosts: string[]): Part[] {
  const parts: Part[] = [];
  let last = 0;
  for (const match of body.matchAll(URL_IN_TEXT)) {
    const raw = match[0].replace(TRAILING, "");
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if (url.username || url.password || !allowed(url.hostname, hosts)) continue;
    const start = match.index;
    if (start > last) parts.push({ kind: "text", text: body.slice(last, start) });
    parts.push({ kind: "link", text: raw, href: url.href });
    last = start + raw.length;
  }
  if (last < body.length) parts.push({ kind: "text", text: body.slice(last) });
  return parts;
}
