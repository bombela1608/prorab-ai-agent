import type { SearchQuery } from "@/generated/graphql/staff";
import type { RecentRecord } from "@/ui/data/recent-records";
import type { MenuGroup } from "@/ui/menu";
import { t, type MessageKey } from "@/ui/messages";
import type { SearchEntry, SearchGroup } from "@/ui/search-dialog";
import { customerHref } from "./customers/customer-paths";
import { conversationHref } from "./inbox/inbox-shared";
import { invoiceHref } from "./invoices/invoice-paths";
import { leadHref } from "./leads/lead-shared";
import { orderHref } from "./orders/order-paths";
import { quoteHref } from "./quotes/quote-paths";

// Links and groups of the search in the top bar (PILOT-F9).

type Result = SearchQuery["search"][number];

/** The page of each kind that the search finds. A kind without a page here is left out. */
const PAGES: Record<string, (slug: string, id: string) => string> = {
  CUSTOMER: customerHref,
  LEAD: leadHref,
  QUOTE: quoteHref,
  SALES_ORDER: orderHref,
  INVOICE: invoiceHref,
  CONVERSATION: (slug, id) => conversationHref(slug, id),
};

/** The key of the line of a record, the same in the results and in the last opened. */
export const entryKey = (record: { type: string; id: string }) => `${record.type}:${record.id}`;

/** The page of a record, or null for a kind without one. */
export function recordHref(slug: string, record: { type: string; id: string }): string | null {
  return PAGES[record.type]?.(slug, record.id) ?? null;
}

/**
 * The results by kind. A kind comes where its first record is, so a record whose number was typed exactly, which the
 * server puts first, leads its group.
 */
export function resultGroups(slug: string, results: readonly Result[]): SearchGroup[] {
  const groups = new Map<string, SearchGroup>();
  for (const result of results) {
    const href = recordHref(slug, result.subject);
    if (!href) continue;
    const type = result.subject.type;
    const group = groups.get(type) ?? { key: type, title: t(`search.groups.${type}` as MessageKey), entries: [] };
    group.entries.push({ key: entryKey(result.subject), label: result.subject.label, detail: result.detail, href });
    groups.set(type, group);
  }
  return [...groups.values()];
}

/** The record of a line, as the list of last opened keeps it, from the results or that list. Null for a page. */
export function recordOf(entry: SearchEntry, results: readonly Result[], recent: readonly RecentRecord[]): RecentRecord | null {
  const result = results.find((candidate) => entryKey(candidate.subject) === entry.key);
  if (result) return { type: result.subject.type, id: result.subject.id, label: result.subject.label, detail: result.detail };
  return recent.find((record) => entryKey(record) === entry.key) ?? null;
}

/** The last opened records as lines: the kind and the second line under the name. */
export function recentEntries(slug: string, records: readonly RecentRecord[]): SearchEntry[] {
  return records.flatMap((record) => {
    const href = recordHref(slug, record);
    if (!href) return [];
    const kind = t(`search.kinds.${record.type}` as MessageKey);
    return [{ key: entryKey(record), label: record.label, detail: record.detail ? `${kind} · ${record.detail}` : kind, href }];
  });
}

/** The pages of the menu of the person, each once, to find by name. */
export function menuPages(menu: readonly MenuGroup[]): SearchEntry[] {
  return menu.flatMap((group) => group.children ?? [group]).map((entry) => ({ key: `page:${entry.href}`, label: entry.label, href: entry.href }));
}
