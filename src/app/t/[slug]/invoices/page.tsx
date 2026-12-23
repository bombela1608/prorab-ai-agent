import type { Metadata } from "next";
import Link from "next/link";
import { InvoiceCountsDocument, InvoicesDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { isCalendarDate } from "@/platform/time/zones";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { DUE_PARAM, firstView, INVOICE_VIEWS, isInvoiceView, VIEW_PARAM, viewVariables } from "./invoice-model";
import { newInvoiceHref } from "./invoice-paths";
import { InvoicesView } from "./invoices-view";

export const metadata: Metadata = { title: t("invoices.title") };

const LINK_BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-pill bg-brand px-4 font-semibold text-on-brand hover:bg-brand-hover";

/**
 * Invoices by view: Overdue, Open, Drafts, Paid and All. It opens with Overdue if there are any, otherwise with Open.
 * Cost: `InvoiceCounts` and `Invoices`; at the same time when the address names the view, else one after the other,
 * because the counts choose the view (#359).
 */
export default async function InvoicesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "invoice.read");
  // The open invoices due on one day, from the dashboard (PILOT-F7.D17).
  const due = typeof query[DUE_PARAM] === "string" && isCalendarDate(query[DUE_PARAM]) ? query[DUE_PARAM] : null;
  const named = due ? "open" : isInvoiceView(query[VIEW_PARAM]) ? query[VIEW_PARAM] : null;
  const [counts, ofNamed] = await Promise.all([
    runOperation(context, InvoiceCountsDocument, {}),
    named ? runOperation(context, InvoicesDocument, viewVariables(named, due)) : null,
  ]);
  const overdue = counts.overdue.totalCount ?? 0;
  const view = named ?? firstView(overdue);
  const first = ofNamed ?? (await runOperation(context, InvoicesDocument, INVOICE_VIEWS[view]));
  return (
    <>
      <PageHeader
        title={t("invoices.title")}
        actions={
          context.session.can("invoice.manage") && (
            <Link href={newInvoiceHref(slug)} className={LINK_BUTTON}>
              {t("invoices.newInvoice")}
            </Link>
          )
        }
      />
      <InvoicesView
        key={`${view}-${due ?? ""}`}
        slug={slug}
        view={view}
        due={due}
        initial={first.invoices}
        counts={{ overdue, open: counts.open.totalCount ?? 0, drafts: counts.drafts.totalCount ?? 0 }}
        zone={counts.tenant.timeZone}
        locations={counts.locations.nodes}
        now={new Date().getTime()}
      />
    </>
  );
}
