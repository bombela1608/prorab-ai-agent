import type { Metadata } from "next";
import { QuoteCountsDocument, QuotesDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { firstView, isQuoteView, QUOTE_VIEWS, VIEW_PARAM } from "./quote-model";
import { QuotesView } from "./quotes-view";

export const metadata: Metadata = { title: t("quotes.title") };

/**
 * Quotes by view: Open, To approve, Accepted, Ended and All (PILOT-F4). It opens with To approve if any quote waits there,
 * otherwise with Open. Cost: `QuoteCounts` and `Quotes`; at the same time when the address names the view, else one after
 * the other, because the counts choose the view.
 */
export default async function QuotesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "quote.read");
  const named = isQuoteView(query[VIEW_PARAM]) ? query[VIEW_PARAM] : null;
  const [counts, ofNamed] = await Promise.all([runOperation(context, QuoteCountsDocument, {}), named ? runOperation(context, QuotesDocument, QUOTE_VIEWS[named]) : null]);
  const toApprove = counts.toApprove.totalCount ?? 0;
  const view = named ?? firstView(toApprove);
  const first = ofNamed ?? (await runOperation(context, QuotesDocument, QUOTE_VIEWS[view]));
  return (
    <>
      <PageHeader title={t("quotes.title")} />
      <QuotesView key={view} slug={slug} view={view} initial={first.quotes} toApprove={toApprove} zone={counts.tenant.timeZone} now={new Date().getTime()} />
    </>
  );
}
