// Prints the text of the PDF attached to the newest email to an address in Mailpit: `tsx e2e/setup/pdf-text.ts <email>`.
// unpdf is an ES module, which Playwright specs cannot load, so the spec runs this (MVP-I4, done when 2).
import { extractText, getDocumentProxy } from "unpdf";

const MAILPIT = "http://localhost:8025";

async function main() {
  const to = process.argv[2];
  const search = (await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json()) as { messages: { ID: string }[] };
  for (const { ID } of search.messages) {
    const message = (await (await fetch(`${MAILPIT}/api/v1/message/${ID}`)).json()) as { Attachments: { PartID: string; ContentType: string }[] };
    const pdf = message.Attachments.find((part) => part.ContentType === "application/pdf");
    if (!pdf) continue;
    const bytes = new Uint8Array(await (await fetch(`${MAILPIT}/api/v1/message/${ID}/part/${pdf.PartID}`)).arrayBuffer());
    const { text } = await extractText(await getDocumentProxy(bytes), { mergePages: true });
    process.stdout.write(text);
    return;
  }
  process.exitCode = 1;
}

void main();
