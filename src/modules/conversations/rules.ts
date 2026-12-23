import { randomBytes } from "node:crypto";
import { config, LOOPBACK_HOSTS } from "@/platform/config";

// Values and checks of conversations: PILOT-B1 in docs/milestones/pilot/backend.md and the values of the pilot in
// docs/milestones/README.md.

/** The events of the workflow that a person sends with an operation of the staff schema. The mock gives the same (#271). */
export const STAFF_EVENTS: ReadonlySet<string> = new Set(["staff_accepted", "returned_to_ai", "staff_resolved", "marked_spam"]);

/** Longest message, of a visitor or of staff. */
export const MESSAGE_MAX = 2000;

/** Longest name of a widget, as every name. */
export const WIDGET_NAME_MAX = 200;

/** Longest greeting of a widget: it is a message the visitor sees first. */
export const WIDGET_GREETING_MAX = MESSAGE_MAX;

/** A company has one widget in the pilot (PILOT-B1, decided). */
export const WIDGETS_PER_COMPANY = 1;

/** A resolved conversation can be continued for this long; then it is closed. */
export const REOPEN_WINDOW_HOURS = 72;

/** The event of the timer that closes a resolved conversation. */
export const REOPEN_WINDOW_ELAPSED = "reopen_window_elapsed";

/** The lead source of the website chat, made with the first widget. */
export const CHAT_SOURCE = { name: "Website chat", kind: "chat" } as const;

/** The channel kind of the widget, in channel_account.kind and message.channel. */
export const WEB = "web";

/** Bytes of a widget key: public, but not guessable, so keys cannot be listed. */
const WIDGET_KEY_BYTES = 18;

/** Prefix of a widget key, so a key in a page or a log tells what it is. */
const WIDGET_KEY_PREFIX = "wk_";

/** A new widget key. */
export function newWidgetKey(): string {
  return WIDGET_KEY_PREFIX + randomBytes(WIDGET_KEY_BYTES).toString("base64url");
}

/** A color of the widget: #rgb or #rrggbb. */
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function isColor(value: string): boolean {
  return COLOR.test(value);
}

/** True when this installation runs on this computer, where an http://localhost website may show the chat. */
function onThisComputer(): boolean {
  return LOOPBACK_HOSTS.includes(new URL(config().APP_URL).hostname);
}

/**
 * The origin of an allowed website, or null if it is not one: https with a host and nothing after it, such as
 * https://www.example.com. http://localhost is accepted only outside production (PILOT-B1, decided).
 */
export function allowedOrigin(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.origin === "null" || url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) return null;
  if (url.protocol === "https:") return url.origin;
  if (url.protocol === "http:" && LOOPBACK_HOSTS.includes(url.hostname) && onThisComputer()) return url.origin;
  return null;
}

/** The event that asks the worker for an answer of AI, in the job group `ai` (PILOT-B3.3). */
export const AI_RUN_REQUESTED = "ai_run.requested";
