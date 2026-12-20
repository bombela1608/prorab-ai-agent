import type { WaitingQuote } from "./approvals-block";

// What "To approve" shows of the quotes in the view To approve (PILOT-F7 D11, #495). The server decides who may approve;
// this only leaves out the person's own quotes, which nobody approves (PILOT-B4).

/** How many quotes the block shows; the link opens the whole list. */
export const APPROVALS_SHOWN = 5;

interface QuoteNode {
  id: string;
  number: string;
  customer: { displayName: string };
  total: { amount: string; currency: string };
  discount: { amount: string; currency: string };
  createdBy: { id?: string | null; name: string };
}

/**
 * The quotes for the block and its count. The count is that of the list's view To approve, so both show the same
 * number (decided by team in owner's absence, #495).
 */
export function waitingQuotesOf(page: { totalCount?: number | null; nodes: QuoteNode[] }, memberId: string): { quotes: WaitingQuote[]; total: number } {
  const quotes = page.nodes
    .filter((node) => node.createdBy.id !== memberId)
    .slice(0, APPROVALS_SHOWN)
    .map((node) => ({
      id: node.id,
      number: node.number,
      customer: node.customer.displayName,
      total: node.total,
      author: node.createdBy.name,
      discount: Number(node.discount.amount) > 0 ? node.discount : null,
    }));
  return { quotes, total: page.totalCount ?? page.nodes.length };
}
