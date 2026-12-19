// Turns the text of a document into blocks: headings, paragraphs and tables. The reading process uses it, which has no
// database credentials, so this file imports nothing of the application.

export type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "text"; text: string }
  | { kind: "table"; header: string[]; rows: string[][] };

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const TABLE_LINE = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

const cellsOf = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());

/** Blocks of plain text: paragraphs are separated by empty lines. Lines of one paragraph keep their breaks. */
export function parsePlainText(text: string): Block[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => ({ kind: "text", text: part }));
}

/** Blocks of Markdown: `#` headings, tables with a rule under their header, and paragraphs. */
export function parseMarkdown(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ kind: "text", text: paragraph.join("\n").trim() });
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
    } else if (TABLE_LINE.test(line) && TABLE_RULE.test(lines[index + 1] ?? "")) {
      flush();
      const header = cellsOf(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && TABLE_LINE.test(lines[index])) rows.push(cellsOf(lines[index++]));
      index -= 1;
      blocks.push({ kind: "table", header, rows });
    } else if (line.trim() === "") {
      flush();
    } else {
      paragraph.push(line);
    }
  }
  flush();
  return blocks.filter((block) => block.kind !== "text" || block.text);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** The text of a piece of HTML: without tags, with entities decoded and spaces joined. */
function textOf(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
      if (name.startsWith("#x") || name.startsWith("#X")) return String.fromCodePoint(parseInt(name.slice(2), 16));
      if (name.startsWith("#")) return String.fromCodePoint(parseInt(name.slice(1), 10));
      return ENTITIES[name.toLowerCase()] ?? entity;
    })
    .replace(/[ \t]+/g, " ")
    .trim();
}

/**
 * Blocks of the HTML that mammoth makes from a Word document: headings `h1` to `h6`, paragraphs, items of lists and
 * tables. The first row of a table is its header.
 */
export function parseWordHtml(html: string): Block[] {
  const blocks: Block[] = [];
  const parts = /<table\b[\s\S]*?<\/table>|<(h[1-6]|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  for (const match of html.matchAll(parts)) {
    if (match[1]) {
      const text = textOf(match[2]);
      if (!text) continue;
      const tag = match[1].toLowerCase();
      blocks.push(tag.startsWith("h") ? { kind: "heading", level: Number(tag[1]), text } : { kind: "text", text });
      continue;
    }
    const rows = [...match[0].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((row) => [...row[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((cell) => textOf(cell[1])));
    if (rows.length > 0) blocks.push({ kind: "table", header: rows[0], rows: rows.slice(1) });
  }
  return blocks;
}

/** Does any block hold text? A scanned PDF has pages, but none with text. */
export function hasText(blocks: Block[]): boolean {
  return blocks.some((block) => (block.kind === "table" ? [...block.header, ...block.rows.flat()].some((cell) => cell.trim()) : block.text.trim()));
}
