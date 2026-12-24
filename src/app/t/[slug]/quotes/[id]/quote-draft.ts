import type { DocumentLineInput, QuoteInput } from "@/generated/graphql/staff";
import { moneyText, parseMoney } from "@/ui/format";
import type { LineDraft } from "@/ui/line-items-editor";

// The draft of a quote as its editor holds it (PILOT-F4.2): the lines of the order editor, the last day and the message.

/** A quantity as the server takes it: up to 4 decimals. */
const QUANTITY = /^\d+(\.\d{1,4})?$/;

interface SavedQuote {
  customer: { id: string };
  /** The lead the quote started from; every save keeps it, since a save without it unlinks the lead. */
  lead?: { id: string } | null;
  location: { id: string };
  address?: { id: string } | null;
  validUntil: string;
  message?: string | null;
  lines: { id: string; catalogItem?: { id: string } | null; quantity: string; unitPrice: { amount: string }; discount?: { amount: string } | null }[];
}

export interface QuoteDraft {
  lines: LineDraft[];
  validUntil: string;
  message: string;
}

/** The saved lines as the editor shows them: amounts such as 140.00, an empty discount for none. */
export function linesOf(quote: SavedQuote): LineDraft[] {
  return quote.lines.map((line) => ({
    key: line.id,
    itemId: line.catalogItem?.id ?? "",
    quantity: line.quantity,
    unitPrice: moneyText(line.unitPrice.amount),
    discount: line.discount ? moneyText(line.discount.amount) : "",
  }));
}

export function draftOf(quote: SavedQuote): QuoteDraft {
  return { lines: linesOf(quote), validUntil: quote.validUntil, message: quote.message ?? "" };
}

/** A line as the API takes it, or null while it is not complete. An empty price is the price of the service. */
function lineInput(line: LineDraft, currency: string): DocumentLineInput | null {
  if (!line.itemId || !QUANTITY.test(line.quantity.trim()) || Number(line.quantity) <= 0) return null;
  const unit = line.unitPrice.trim() ? parseMoney(line.unitPrice) : null;
  const discount = line.discount.trim() ? parseMoney(line.discount) : null;
  if ((line.unitPrice.trim() && unit === null) || (line.discount.trim() && discount === null)) return null;
  return {
    catalogItemId: line.itemId,
    quantity: line.quantity.trim(),
    ...(unit !== null ? { unitPrice: { amount: unit, currency } } : {}),
    ...(discount !== null ? { discount: { amount: discount, currency } } : {}),
  };
}

/** What quoteSave takes for the draft, or null while a line is not complete: then nothing is saved yet. */
export function inputOf(quote: SavedQuote, draft: QuoteDraft, currency: string): QuoteInput | null {
  const lines = draft.lines.map((line) => lineInput(line, currency));
  if (lines.some((line) => line === null)) return null;
  return {
    customerId: quote.customer.id,
    leadId: quote.lead?.id ?? null,
    locationId: quote.location.id,
    addressId: quote.address?.id ?? null,
    validUntil: draft.validUntil,
    message: draft.message.trim() || null,
    lines: lines as DocumentLineInput[],
  };
}

/** Whether two drafts would save the same: typing that ends where it started saves nothing. */
export function sameDraft(a: QuoteDraft, b: QuoteDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
