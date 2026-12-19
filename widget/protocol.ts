// Messages between the button on the page of the company (widget/loader.ts) and the chat in the frame
// (widget/frame/main.tsx). They carry no content of the conversation, because the page of the company can read them.

export const SOURCE = "prorab-chat";

/** From the frame to the page. */
export type FrameMessage =
  | { source: typeof SOURCE; type: "ready" }
  | { source: typeof SOURCE; type: "unavailable" }
  | { source: typeof SOURCE; type: "unread"; count: number }
  | { source: typeof SOURCE; type: "close" };

/** From the page to the frame. */
export type PageMessage = { source: typeof SOURCE; type: "opened" } | { source: typeof SOURCE; type: "closed" };

/** A message without its `source`, which the sender adds. */
export type Body<T> = T extends unknown ? Omit<T, "source"> : never;

export function isMessage<T extends { source: string; type: string }>(data: unknown): data is T {
  return typeof data === "object" && data !== null && (data as { source?: unknown }).source === SOURCE && typeof (data as { type?: unknown }).type === "string";
}

/** The path of the chat page on widget.<platform>, which the script opens in its frame. */
export const FRAME_PATH = "/frame";

/** Query parameters of the frame address, which the script sets and the frame reads. */
export const FRAME_PARAMS = { key: "key", locale: "lang" } as const;

export { CHAT_ASSETS } from "./paths.mjs";
