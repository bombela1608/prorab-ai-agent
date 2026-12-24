"use client";

import { FilePen } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useMemo } from "react";
import { QuotesDocument, type QuoteRowFragment, type QuotesQuery } from "@/generated/graphql/staff";
import { AvatarName } from "@/ui/avatar";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection } from "@/ui/data/client";
import { EmptyState } from "@/ui/empty-state";
import { formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { Tabs } from "@/ui/tabs";
import { QUOTE_VIEWS, validityText, VIEW_PARAM, type QuoteView } from "./quote-model";
import { quoteHref, quotesHref } from "./quote-paths";

const VIEWS: QuoteView[] = ["open", "toApprove", "accepted", "ended", "all"];
/** The first revision has no mark; later ones say which they are. */
const FIRST_REVISION = 1;

/** The quotes of one view, newest first, with the number waiting for an approval on its view. */
export function QuotesView({
  slug,
  view,
  initial,
  toApprove,
  zone,
  now,
}: {
  slug: string;
  view: QuoteView;
  initial: QuotesQuery["quotes"];
  toApprove: number;
  /** The zone of the company, where the last day of a quote ends. */
  zone: string;
  /** The time of the load, for the days left. */
  now: number;
}) {
  const router = useRouter();
  const variables = useMemo(() => QUOTE_VIEWS[view], [view]);
  const pick = useCallback((result: QuotesQuery) => result.quotes, []);
  const { nodes, hasNextPage, loadMore, loadingMore, error } = useConnection(QuotesDocument, initial, variables, pick);

  const columns: Column<QuoteRowFragment>[] = [
    {
      key: "number",
      header: t("quotes.number"),
      primary: true,
      cell: (quote) => (quote.revision > FIRST_REVISION ? t("quotes.revision", { number: quote.number, revision: quote.revision }) : quote.number),
    },
    { key: "customer", header: t("quotes.customer"), cell: (quote) => <AvatarName name={quote.customer.displayName} /> },
    { key: "validUntil", header: t("quotes.validUntil"), cell: (quote) => validityText(quote, zone, now) },
    { key: "status", header: t("quotes.status"), cell: (quote) => <StatusBadge machine="quote" state={quote.status} /> },
    { key: "total", header: t("quotes.total"), numeric: true, cell: (quote) => formatMoney(quote.total.amount, quote.total.currency) },
  ];

  return (
    <>
      <Tabs
        label={t("quotes.views")}
        value={view}
        items={VIEWS.map((target) => ({ key: target, label: t(`quotes.view.${target}`), href: `${quotesHref(slug)}?${VIEW_PARAM}=${target}`, count: target === "toApprove" ? toApprove : null, tone: target === "toApprove" ? ("warning" as const) : undefined }))}
      />
      <DataTable
        caption={t(`quotes.view.${view}`)}
        columns={columns}
        rows={nodes}
        hasNextPage={hasNextPage}
        onLoadMore={loadMore}
        loadingMore={loadingMore}
        onOpen={(quote) => router.push(quoteHref(slug, quote.id))}
        error={error ? { reference: error.kind === "failed" ? error.requestId : null, onRetry: loadMore } : null}
        empty={<EmptyState icon={<FilePen size={32} />} title={t("quotes.empty")} description={t(`quotes.emptyHint.${view}`)} />}
      />
    </>
  );
}
