import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { QuotePageDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { QuoteView } from "./quote-view";

export const metadata: Metadata = { title: t("quotes.title") };

/** One quote. A draft is edited in place and saves itself (PILOT-F4.2). Cost: `QuotePage`. */
export default async function QuotePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const context = await requireStaff(slug, "quote.read");
  const data = await runOperation(context, QuotePageDocument, { id });
  if (!data.quote) notFound();
  return <QuoteView slug={slug} data={data} canManage={context.session.can("quote.manage")} now={new Date().getTime()} />;
}
