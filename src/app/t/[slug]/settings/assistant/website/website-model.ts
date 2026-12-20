// The website settings of the assistant (PILOT-F3.3): the code to put on a website, whether the widget was seen there,
// and the allowed websites as one per line.

/** How recent a visit of the widget counts as "seen on a website". */
export const SEEN_HOURS = 24;
const HOUR_MS = 3_600_000;

/** The code to put on a website: the loader of the widget host with the key of the widget, as in docs/operations.md. */
export function widgetCode(widgetOrigin: string, publicKey: string): string {
  return `<script src="${widgetOrigin}/widget.js?key=${encodeURIComponent(publicKey)}" defer></script>`;
}

/** True if the widget was loaded on an allowed website in the last SEEN_HOURS hours. */
export function seenRecently(lastSeenAt: string | null | undefined, now: number): boolean {
  if (!lastSeenAt) return false;
  const at = Date.parse(lastSeenAt);
  return !Number.isNaN(at) && now - at <= SEEN_HOURS * HOUR_MS;
}

/** The websites of the field, one per line, without empty lines. */
export function websitesOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** Hosts that may be on http, as the server takes them outside production (LOOPBACK_HOSTS of the config). */
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

/**
 * The first line that is not a website as https://www.example.com, or null. http is taken only for this computer; the
 * server decides whether it is allowed there, and refuses it in production.
 */
export function wrongWebsite(text: string): string | null {
  for (const line of websitesOf(text)) {
    let url: URL;
    try {
      url = new URL(line);
    } catch {
      return line;
    }
    const bare = !url.username && !url.password && !url.search && !url.hash && (url.pathname === "/" || url.pathname === "");
    const secure = url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.includes(url.hostname));
    if (!bare || !secure) return line;
  }
  return null;
}

interface FieldError {
  field?: readonly string[] | null;
  message: string;
}

/**
 * The refusals of the server with a wrong website moved to the field of all websites, which is one text, and named by
 * its line, as `wrongText` words it. Other refusals stay as they are.
 */
export function onWebsitesField<Refusal extends FieldError>(errors: Refusal[], websites: readonly string[], wrongText: (line: string) => string): Refusal[] {
  return errors.map((error) =>
    error.field?.[0] === "input" && error.field[1] === "allowedOrigins" && error.field.length > 2
      ? { ...error, field: ["input", "allowedOrigins"], message: wrongText(websites[Number(error.field[2])] ?? "") }
      : error,
  );
}
