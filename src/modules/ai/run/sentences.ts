// An answer is shown sentence by sentence (PILOT-B3): each sentence is checked and saved on its own, so a person who
// takes over stops the answer before its next sentence.

/** The sentences of a text: each ends at ".", "!", "?" or "…" followed by a space, or at a line break. */
export function sentencesOf(text: string): string[] {
  return text
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?…])\s+/))
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}
