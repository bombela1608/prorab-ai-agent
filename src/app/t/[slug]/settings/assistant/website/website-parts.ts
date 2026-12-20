import { formatMoment } from "@/ui/format";
import { t } from "@/ui/messages";

// The pure parts of the website chat settings (PILOT-F3.3): the websites as lines, the line of code for a website, and
// whether the chat was seen on a website lately.

/** How recent a visit of a website must be to count as "seen": a day, as the story says. */
export const SEEN_WITHIN_MS = 24 * 60 * 60 * 1000;

/** The longest greeting, as WIDGET_GREETING_MAX of the server. */
export const GREETING_MAX = 2000;

const ORIGIN = /^https:\/\/[a-z0-9.-]+(:\d+)?\/?$/i;
const COLOR = /^#[0-9a-f]{6}$/i;

/** The websites of a text with one per line, empty lines left out. */
export function originsOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** The first line that is not a website as https://www.example.com, or null. The server checks the same and more. */
export function wrongOrigin(text: string): string | null {
  return originsOf(text).find((origin) => !ORIGIN.test(origin)) ?? null;
}

export const isColor = (value: string) => COLOR.test(value);

/** The line a company puts in its pages, as docs/operations.md#checking-the-chat-widget shows it. */
export function embedCode(widgetOrigin: string, key: string): string {
  return `<script src="${widgetOrigin}/widget.js?key=${encodeURIComponent(key)}" defer></script>`;
}

/** Whether the chat was seen on a website in the last day, always in words. */
export function seenState(lastSeenAt: string | null | undefined, now: number, timeZone: string): { seen: boolean; text: string } {
  if (lastSeenAt && now - Date.parse(lastSeenAt) <= SEEN_WITHIN_MS) {
    return { seen: true, text: t("website.seen", { time: formatMoment(lastSeenAt, timeZone, "en-US", now) }) };
  }
  return { seen: false, text: t("website.notSeen") };
}
