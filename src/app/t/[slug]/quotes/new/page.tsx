import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NewQuoteDocument, NewQuoteLeadDocument, type QuoteFieldsFragment } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { QuoteView } from "../[id]/quote-view";
import { defaultValidUntil } from "../quote-model";

export const metadata: Metadata = { title: t("quotes.newQuote") };

const ZERO = (currency: string) => ({ amount: "0", currency });

/**
 * A new quote for a customer, at the oldest location of the company. Nothing is stored until the first line is complete:
 * then the draft saves itself and the page moves to its address (PILOT-F4). From a lead, the quote keeps the lead, which
 * becomes "Quoted" when the quote is sent. Cost: `NewQuote`, and `NewQuoteLead` from a lead.
 */
export default async function NewQuotePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const { customer: customerId, lead: leadId } = await searchParams;
  const context = await requireStaff(slug, "quote.manage");
  if (typeof customerId !== "string") notFound();
  const [data, lead] = await Promise.all([
    runOperation(context, NewQuoteDocument, { customerId }),
    typeof leadId === "string" ? runOperation(context, NewQuoteLeadDocument, { id: leadId }).then((answer) => answer.lead) : null,
  ]);
  // A lead of another customer would be refused at the first save; the page does not offer it.
  if (typeof leadId === "string" && (!lead || (lead.customer && lead.customer.id !== customerId))) notFound();
  const location = data.locations.nodes.filter((entry) => !entry.archivedAt).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0];
  if (!data.customer || !location) notFound();
  const now = new Date().getTime();
  const { currency } = data.tenant;
  const quote: QuoteFieldsFragment = {
    id: "",
    version: 0,
    number: "",
    revision: 1,
    status: "DRAFT",
    allowedEvents: [],
    validUntil: defaultValidUntil(location.timeZone, now),
    message: null,
    updatedAt: new Date(now).toISOString(),
    sentAt: null,
    viewedAt: null,
    acceptedAt: null,
    acceptedName: null,
    acceptedNote: null,
    declineReason: null,
    publicUrl: null,
    createdBy: { id: context.session.actor.id, name: "" },
    approval: null,
    lead: lead ? { id: lead.id, contactName: lead.contactName ?? null } : null,
    order: null,
    customer: { id: data.customer.id, displayName: data.customer.displayName },
    location: { id: location.id, name: location.name, timeZone: location.timeZone },
    address: null,
    lines: [],
    subtotal: ZERO(currency),
    discount: ZERO(currency),
    tax: ZERO(currency),
    total: ZERO(currency),
  };
  return <QuoteView slug={slug} data={{ tenant: data.tenant, catalogItems: data.catalogItems, quote }} canManage now={now} />;
}
