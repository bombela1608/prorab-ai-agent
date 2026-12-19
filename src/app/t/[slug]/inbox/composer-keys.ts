// What Enter does in the fields of a conversation (PILOT-F2, decided): in the reply field it sends, and Shift with Enter
// adds a line; on a phone only the button sends. In the internal note Enter only adds a line, so a note can never be sent
// to the customer by a key.

export type DraftKind = "reply" | "note";

export interface EnterInput {
  field: DraftKind;
  key: string;
  shiftKey: boolean;
  /** True while an input method composes a word, such as for Japanese. Enter then ends the word. */
  composing: boolean;
  /** True on a touch screen without a fine pointer, such as a phone. */
  touch: boolean;
}

/** "send" when the key sends the reply; "type" when the field handles the key itself. */
export function enterAction({ field, key, shiftKey, composing, touch }: EnterInput): "send" | "type" {
  if (key !== "Enter" || shiftKey || composing || touch) return "type";
  return field === "reply" ? "send" : "type";
}
