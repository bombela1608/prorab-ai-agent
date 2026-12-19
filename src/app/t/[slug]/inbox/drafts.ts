// The text in the fields of a conversation, kept on this device until it is sent (PILOT-F2, decided). Storage can be
// refused, as in a private window; the fields then work without it.

const PREFIX = "prorab-inbox-draft";

export type DraftField = "reply" | "note";

const keyOf = (slug: string, conversationId: string, field: DraftField) => `${PREFIX}:${slug}:${conversationId}:${field}`;

export function readDraft(slug: string, conversationId: string, field: DraftField): string {
  try {
    return window.localStorage.getItem(keyOf(slug, conversationId, field)) ?? "";
  } catch {
    return "";
  }
}

/** Keeps the text; an empty field removes the draft. */
export function keepDraft(slug: string, conversationId: string, field: DraftField, text: string): void {
  try {
    if (text.trim()) window.localStorage.setItem(keyOf(slug, conversationId, field), text);
    else window.localStorage.removeItem(keyOf(slug, conversationId, field));
  } catch {
    // Storage refused: the draft lasts as long as the page.
  }
}
