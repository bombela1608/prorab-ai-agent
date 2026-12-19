import type { Block } from "./parse";
import { CHUNK_OVERLAP_TOKENS, CHUNK_TOKENS } from "./rules";

// Splits the blocks of a document into passages (PILOT-B2): about CHUNK_TOKENS tokens each, along the headings. A
// passage repeats the last CHUNK_OVERLAP_TOKENS tokens of the one before it in the same section. A row of a table keeps
// the header of its table.

export interface Passage {
  /** The headings above the passage, from the top, such as "Prices > Windows". Null before the first heading. */
  heading: string | null;
  content: string;
}

/** Characters of one token of a long word. BGE-M3 cuts words into pieces of about this length. */
const CHARACTERS_PER_TOKEN = 5;
const HEADING_SEPARATOR = " > ";
const CELL_SEPARATOR = " | ";

/**
 * About the number of tokens of a text for BGE-M3: one per short word and per sign, more for long words. Close enough
 * for the size of a passage, without the tokenizer of the model.
 */
export function tokensOf(text: string): number {
  let tokens = 0;
  for (const piece of text.match(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? []) tokens += Math.max(1, Math.ceil(piece.length / CHARACTERS_PER_TOKEN));
  return tokens;
}

interface Unit {
  text: string;
  tokens: number;
  /** The header line of the table of a row. */
  header: string | null;
  /** A unit repeated from the passage before. A passage of repeated units alone is not kept. */
  repeated?: boolean;
}

/** The last words of a text, about `tokens` tokens long. */
function tail(text: string, tokens: number): string {
  const words = text.split(/\s+/);
  let start = words.length;
  let count = 0;
  while (start > 0 && count + tokensOf(words[start - 1]) <= tokens) count += tokensOf(words[--start]);
  return words.slice(start).join(" ");
}

/** Pieces of a long text, each at most `limit` tokens: by sentences, and a long sentence by words. */
function pieces(text: string, limit: number): string[] {
  if (tokensOf(text) <= limit) return [text];
  const result: string[] = [];
  let current = "";
  const words = (sentence: string) => {
    for (const word of sentence.split(/\s+/)) {
      if (current && tokensOf(`${current} ${word}`) > limit) {
        result.push(current);
        current = "";
      }
      current = current ? `${current} ${word}` : word;
    }
  };
  for (const sentence of text.split(/(?<=[.!?。])\s+/)) {
    if (current && tokensOf(`${current} ${sentence}`) > limit) {
      result.push(current);
      current = "";
    }
    if (tokensOf(sentence) > limit) words(sentence);
    else current = current ? `${current} ${sentence}` : sentence;
  }
  if (current) result.push(current);
  return result;
}

/** The text of units: a table header comes before the first row of its table in the passage. */
function render(units: Unit[]): string {
  const lines: string[] = [];
  let header: string | null = null;
  for (const unit of units) {
    if (unit.header && unit.header !== header) lines.push(unit.header);
    header = unit.header;
    lines.push(unit.text);
  }
  return lines.join("\n");
}

/** The units that the next passage repeats: whole ones from the end, or the last words of the last one. */
function overlap(units: Unit[]): Unit[] {
  const kept: Unit[] = [];
  let tokens = 0;
  for (let index = units.length - 1; index >= 0 && tokens + units[index].tokens <= CHUNK_OVERLAP_TOKENS; index -= 1) {
    kept.unshift({ ...units[index], repeated: true });
    tokens += units[index].tokens;
  }
  if (kept.length > 0 || units.length === 0) return kept;
  const last = units[units.length - 1];
  const text = tail(last.text, CHUNK_OVERLAP_TOKENS);
  return text ? [{ text, tokens: tokensOf(text), header: last.header, repeated: true }] : [];
}

/** Passages of one section: the units under one heading. */
function pack(units: Unit[]): string[] {
  const passages: string[] = [];
  let current: Unit[] = [];
  for (const unit of units) {
    const next = [...current, unit];
    if (current.some((entry) => !entry.repeated) && tokensOf(render(next)) > CHUNK_TOKENS) {
      passages.push(render(current));
      current = [...overlap(current), unit];
    } else {
      current = next;
    }
  }
  if (current.some((entry) => !entry.repeated)) passages.push(render(current));
  return passages;
}

/** Splits blocks into passages along their headings. */
export function splitIntoPassages(blocks: Block[]): Passage[] {
  // Room for the repeated part, so a passage with it stays near CHUNK_TOKENS.
  const limit = CHUNK_TOKENS - CHUNK_OVERLAP_TOKENS;
  const passages: Passage[] = [];
  const headings: { level: number; text: string }[] = [];
  let units: Unit[] = [];
  const flush = () => {
    const heading = headings.length > 0 ? headings.map((entry) => entry.text).join(HEADING_SEPARATOR) : null;
    for (const content of pack(units)) passages.push({ heading, content });
    units = [];
  };
  for (const block of blocks) {
    if (block.kind === "heading") {
      flush();
      while (headings.length > 0 && headings[headings.length - 1].level >= block.level) headings.pop();
      headings.push({ level: block.level, text: block.text });
    } else if (block.kind === "text") {
      for (const text of pieces(block.text, limit)) units.push({ text, tokens: tokensOf(text), header: null });
    } else {
      const header = block.header.join(CELL_SEPARATOR);
      const room = Math.max(limit - tokensOf(header), CHUNK_OVERLAP_TOKENS);
      for (const row of block.rows) for (const text of pieces(row.join(CELL_SEPARATOR), room)) units.push({ text, tokens: tokensOf(text), header });
      // A table without rows is only its header: it is kept as text.
      if (block.rows.length === 0 && header.trim()) units.push({ text: header, tokens: tokensOf(header), header: null });
    }
  }
  flush();
  return passages;
}
