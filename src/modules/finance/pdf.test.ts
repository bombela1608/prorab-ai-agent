import { describe, expect, it } from "vitest";
import { extractText, getDocumentProxy } from "unpdf";
import { renderQuotePdf, type QuoteDocument } from "@/modules/quotes/pdf";
import { renderInvoicePdf, type InvoiceDocument } from "./pdf";

// #571: a line whose description is taller than a page. A row kept on one page lost the text that did not fit, so the
// customer got a PDF without part of the line, and the checksum of the quote proved that PDF.

const company = { brand: { name: "Long Lines Plumbing", legalName: "Long Lines LLC", logo: null }, address: null, phone: "", email: "" } as InvoiceDocument["company"];
/** 200 lines of text, more than one page holds. */
const LONG = Array.from({ length: 200 }, (_, index) => `step ${index + 1}`).join("\n");
const line = { description: LONG, quantity: "1", unitPrice: BigInt(100), discount: BigInt(0), total: BigInt(100) };
const totals = { currency: "USD", subtotal: BigInt(100), discount: BigInt(0), taxTotal: BigInt(0), taxes: [], total: BigInt(100) };

const textOf = async (bytes: Uint8Array) => (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;

describe("a line taller than a page", () => {
  it("goes on over the next page of the quote PDF, with all its text", async () => {
    const quote: QuoteDocument = { company, number: "Q-1", revision: 1, sentOn: "Dec 22, 2026", validUntil: "Jan 21, 2027", customer: { name: "Carla", address: null }, lines: [line], message: null, ...totals };
    const text = await textOf(await renderQuotePdf(quote));
    expect(text).toContain("step 1\n");
    expect(text).toContain("step 200");
    expect(text).toContain("$1.00");
  });

  it("goes on over the next page of the invoice PDF, with all its text", async () => {
    const invoice: InvoiceDocument = {
      company,
      number: "INV-1",
      job: null,
      issuedAt: new Date("2026-12-22T18:00:00Z"),
      dueAt: new Date("2027-01-05T18:00:00Z"),
      timeZone: "America/Los_Angeles",
      customer: { name: "Carla", address: null },
      lines: [line],
      status: "issued",
      balance: BigInt(100),
      ...totals,
    };
    const text = await textOf(await renderInvoicePdf(invoice));
    expect(text).toContain("step 200");
  });
});
