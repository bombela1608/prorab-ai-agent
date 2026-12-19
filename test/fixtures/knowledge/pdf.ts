// Small PDF files for the tests of PILOT-B2, written by hand so the tests need no PDF tool.

/**
 * A PDF of one page whose content is the given drawing operators, with the font Helvetica as /F1. With `protect`, it
 * names a password that no reader knows, as a protected file does.
 */
function pdfWith(content: string, protect = false): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  // The standard security handler: the empty password matches neither the user nor the owner key.
  if (protect) objects.push(`<< /Filter /Standard /V 1 /R 2 /P -4 /O <${"ab".repeat(32)}> /U <${"cd".repeat(32)}> >>`);
  let text = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(text.length);
    text += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  const encrypt = protect ? ` /Encrypt ${objects.length} 0 R /ID [<${"01".repeat(16)}> <${"01".repeat(16)}>]` : "";
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encrypt} >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(text);
}

/** A PDF whose page has these lines of text. */
export function textPdf(lines: string[]): Uint8Array {
  const escape = (line: string) => line.replace(/[\\()]/g, (char) => `\\${char}`);
  return pdfWith(`BT /F1 12 Tf 72 720 Td 14 TL ${lines.map((line) => `(${escape(line)}) Tj T*`).join(" ")} ET`);
}

/** A PDF whose page has only a drawing, as a scanned page has only a picture. */
export function scannedPdf(): Uint8Array {
  return pdfWith("0.5 g 72 72 468 648 re f");
}

/** A PDF that opens only with a password. */
export function protectedPdf(): Uint8Array {
  return pdfWith("BT /F1 12 Tf 72 720 Td (Secret prices) Tj ET", true);
}
