import { describe, expect, it } from "vitest";
import { parseMarkdown, parseWordHtml, type Block } from "./parse";
import { CHUNK_OVERLAP_TOKENS, CHUNK_TOKENS } from "./rules";
import { splitIntoPassages, tokensOf } from "./splitting";

// PILOT-B2: a passage has about 400 tokens, follows the headings, overlaps the one before by 50 tokens, and a row of a
// table keeps the header of its table.

const sentence = (index: number) => `Sentence ${index} tells how the team cleans windows and gutters on a house.`;
const paragraph = (from: number, count: number) => Array.from({ length: count }, (_, index) => sentence(from + index)).join(" ");

describe("parsing", () => {
  it("reads headings, tables and paragraphs of Markdown", () => {
    const blocks = parseMarkdown("# Prices\n\nWe clean windows.\nAnd gutters.\n\n| Service | Price |\n|---|---:|\n| Window | 120 |\n| Gutter | 80 |\n\n## Hours\nOpen at 8.");
    expect(blocks).toEqual([
      { kind: "heading", level: 1, text: "Prices" },
      { kind: "text", text: "We clean windows.\nAnd gutters." },
      { kind: "table", header: ["Service", "Price"], rows: [["Window", "120"], ["Gutter", "80"]] },
      { kind: "heading", level: 2, text: "Hours" },
      { kind: "text", text: "Open at 8." },
    ]);
  });

  it("reads headings, lists and tables of the HTML of a Word document", () => {
    const html = "<h1>Policy</h1><p>Cancel 24 hours before &amp; pay nothing.</p><ul><li>Rule one</li></ul><table><tr><td><p>Service</p></td><td><p>Price</p></td></tr><tr><td><p>Window</p></td><td><p>120</p></td></tr></table>";
    expect(parseWordHtml(html)).toEqual([
      { kind: "heading", level: 1, text: "Policy" },
      { kind: "text", text: "Cancel 24 hours before & pay nothing." },
      { kind: "text", text: "Rule one" },
      { kind: "table", header: ["Service", "Price"], rows: [["Window", "120"]] },
    ]);
  });
});

describe("splitting", () => {
  it("makes passages of about 400 tokens that repeat the last 50 tokens of the one before", () => {
    const passages = splitIntoPassages([{ kind: "text", text: paragraph(0, 200) }]);
    expect(passages.length).toBeGreaterThan(5);
    for (const passage of passages) expect(tokensOf(passage.content)).toBeLessThanOrEqual(CHUNK_TOKENS + CHUNK_OVERLAP_TOKENS);
    for (const passage of passages.slice(0, -1)) expect(tokensOf(passage.content)).toBeGreaterThan(CHUNK_TOKENS - 2 * CHUNK_OVERLAP_TOKENS);
    for (let index = 1; index < passages.length; index += 1) {
      const before = passages[index - 1].content;
      const start = passages[index].content.split(/(?<=\.)\s+/)[0];
      expect(before.endsWith(start)).toBe(true);
      expect(tokensOf(start)).toBeLessThanOrEqual(CHUNK_OVERLAP_TOKENS);
    }
  });

  it("starts a new passage at each heading, and names the headings above it", () => {
    const blocks: Block[] = [
      { kind: "heading", level: 1, text: "Prices" },
      { kind: "heading", level: 2, text: "Windows" },
      { kind: "text", text: "Windows cost 120 dollars." },
      { kind: "heading", level: 2, text: "Gutters" },
      { kind: "text", text: "Gutters cost 80 dollars." },
      { kind: "heading", level: 1, text: "Hours" },
      { kind: "text", text: "We open at 8." },
    ];
    expect(splitIntoPassages([{ kind: "text", text: "Welcome." }, ...blocks])).toEqual([
      { heading: null, content: "Welcome." },
      { heading: "Prices > Windows", content: "Windows cost 120 dollars." },
      { heading: "Prices > Gutters", content: "Gutters cost 80 dollars." },
      { heading: "Hours", content: "We open at 8." },
    ]);
  });

  it("puts the header of a table before its rows in every passage", () => {
    const rows = Array.from({ length: 120 }, (_, index) => [`Service number ${index} with a long name`, `${index * 10} dollars`, "per visit"]);
    const passages = splitIntoPassages([{ kind: "table", header: ["Service", "Price", "Unit"], rows }]);
    expect(passages.length).toBeGreaterThan(2);
    for (const passage of passages) expect(passage.content.split("\n")[0]).toBe("Service | Price | Unit");
    // Every row is in a passage.
    for (const row of rows) expect(passages.some((passage) => passage.content.includes(row.join(" | ")))).toBe(true);
  });

  it("splits one very long sentence by words", () => {
    const passages = splitIntoPassages([{ kind: "text", text: Array.from({ length: 2_000 }, (_, index) => `word${index}`).join(" ") }]);
    expect(passages.length).toBeGreaterThan(3);
    for (const passage of passages) expect(tokensOf(passage.content)).toBeLessThanOrEqual(CHUNK_TOKENS + CHUNK_OVERLAP_TOKENS);
  });
});
