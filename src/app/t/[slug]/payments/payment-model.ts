import { addDays, zonedToUtc } from "@/platform/time/zones";

/** The first minute of a day. */
const DAY_START = "00:00";

// Spreading a payment over open invoices (MVP-F9): the oldest due first, each up to its balance. The person can change
// the parts; their sum must be the payment.

export interface OpenInvoice {
  id: string;
  number: string | null;
  dueAt: string | null;
  /** In cents. */
  balance: bigint;
}

/** The invoices in the order that gets money first: a chosen one first, then by due date, the oldest first. */
export function payOrder<Invoice extends OpenInvoice>(invoices: Invoice[], first?: string | null): Invoice[] {
  return [...invoices].sort((a, b) => Number(b.id === first) - Number(a.id === first) || (a.dueAt ?? "").localeCompare(b.dueAt ?? "") || a.id.localeCompare(b.id));
}

/** The part of each invoice, in cents, by id. What is left over goes on no invoice: then the amount is too high. */
export function spread(amount: bigint, invoices: OpenInvoice[]): { parts: Map<string, bigint>; left: bigint } {
  const parts = new Map<string, bigint>();
  let left = amount;
  for (const invoice of invoices) {
    const part = left < invoice.balance ? left : invoice.balance;
    parts.set(invoice.id, part > BigInt(0) ? part : BigInt(0));
    left -= parts.get(invoice.id)!;
  }
  return { parts, left };
}

interface Page<Node> {
  nodes: Node[];
  pageInfo: { hasNextPage: boolean; endCursor?: string | null };
}

/** The most pages of open invoices a payment loads: 2,000 invoices of one customer at 100 a page. */
export const OPEN_INVOICE_PAGES_MAX = 20;

/**
 * Every node of a list, page by page (#156): the oldest due invoice may lie beyond the first page. Null when a page
 * fails or there are more than `maxPages`, so the page never spreads a payment over a part that looks whole.
 */
export async function allPages<Node>(fetchPage: (after: string | null) => Promise<Page<Node> | null>, maxPages = OPEN_INVOICE_PAGES_MAX): Promise<Node[] | null> {
  const nodes: Node[] = [];
  let after: string | null = null;
  for (let count = 0; count < maxPages; count++) {
    const page: Page<Node> | null = await fetchPage(after);
    if (!page) return null;
    nodes.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) return nodes;
    after = page.pageInfo.endCursor ?? null;
  }
  return null;
}

/**
 * The instants of the dashboard's days in the zone of the company (#433): from the start of the first day to the start
 * of the day after the last, as `ownerDashboard` reads its period. Null if a day does not exist in the zone.
 */
export function paymentsPeriodOf(days: { from: string; to: string }, zone: string): { from: string; to: string } | null {
  const from = zonedToUtc(days.from, DAY_START, zone);
  const to = zonedToUtc(addDays(days.to, 1), DAY_START, zone);
  return from && to ? { from: from.toISOString(), to: to.toISOString() } : null;
}
