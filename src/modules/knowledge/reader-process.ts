// The process that reads one uploaded document (PILOT-B2). readDocument starts it without database credentials or other
// secrets, as docs/multi-tenancy.md#isolation asks: a parser that runs foreign code then reaches no data.
// Input: the type of the file as the first argument, the content on stdin. Output: one line of JSON on stdout, either
// `{ "blocks": [...] }` or `{ "error": "<code>" }`.
// The parsers are loaded only for their type, so a text file starts the process quickly.
import { hasText, parseMarkdown, parsePlainText, parseWordHtml, type Block } from "./parse";

type Answer = { blocks: Block[] } | { error: "no_text" | "password" | "damaged" };

// A protected Word file is an OLE file, not a ZIP file.
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
// pdf.js names the error of a protected file so.
const PDF_PASSWORD_ERROR = "PasswordException";

async function readPdf(bytes: Uint8Array): Promise<Answer> {
  let pages: string[];
  const { extractText, getDocumentProxy } = await import("unpdf");
  try {
    const pdf = await getDocumentProxy(bytes);
    pages = (await extractText(pdf, { mergePages: false })).text;
  } catch (error) {
    return { error: error instanceof Error && error.name === PDF_PASSWORD_ERROR ? "password" : "damaged" };
  }
  return { blocks: pages.flatMap((page) => parsePlainText(page)) };
}

async function readWord(bytes: Uint8Array): Promise<Answer> {
  if (OLE.every((byte, index) => bytes[index] === byte)) return { error: "password" };
  const { default: mammoth } = await import("mammoth");
  try {
    const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) });
    return { blocks: parseWordHtml(value) };
  } catch {
    return { error: "damaged" };
  }
}

function readText(bytes: Uint8Array, markdown: boolean): Answer {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { error: "damaged" };
  }
  return { blocks: markdown ? parseMarkdown(text) : parsePlainText(text) };
}

async function read(type: string, bytes: Uint8Array): Promise<Answer> {
  const answer =
    type === "application/pdf"
      ? await readPdf(bytes)
      : type === DOCX
        ? await readWord(bytes)
        : type === "text/plain" || type === "text/markdown"
          ? readText(bytes, type === "text/markdown")
          : ({ error: "damaged" } as const);
  if ("blocks" in answer && !hasText(answer.blocks)) return { error: "no_text" };
  return answer;
}

async function main() {
  const parts: Buffer[] = [];
  for await (const part of process.stdin) parts.push(part as Buffer);
  const answer = await read(process.argv[2] ?? "", new Uint8Array(Buffer.concat(parts)));
  process.stdout.write(`${JSON.stringify(answer)}\n`);
}

void main();
