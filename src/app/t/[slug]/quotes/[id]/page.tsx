import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { QuotePageDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { QuoteView } from "./quote-view";

export const metadata: Metadata = { title: t("quotes.title") };

/** One quote: a draft is edited and sent, a sent one is changed by a new revision (PILOT-F4.2, F4.3). Cost: `QuotePage`. */
export default async function QuotePage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const context = await requireStaff(slug, "quote.read");
  const data = await runOperation(context, QuotePageDocument, { id });
  if (!data.quote) notFound();
  return (
    <QuoteView
      // By the quote only: the view takes in a newer version from the server and keeps what is open, such as the form to
      // withdraw. A key with the version started the view again after each step, which closed that form.
      key={data.quote.id}
      slug={slug}
      data={{ ...data, quote: data.quote }}
      canManage={context.session.can("quote.manage")}
      now={new Date().getTime()}
    />
  );
}
