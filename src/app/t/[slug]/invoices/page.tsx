import type { Metadata } from "next";
import Link from "next/link";
import { InvoiceCountsDocument, InvoicesDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { isCalendarDate } from "@/platform/time/zones";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { isUuid } from "@/platform/ids";
import { LOCATION_FILTER_PARAM, locationFilterOf } from "../list-filters";
import { listLocations } from "../list-locations";
import { DUE_PARAM, firstView, isInvoiceView, VIEW_PARAM, viewVariables } from "./invoice-model";
import { newInvoiceHref } from "./invoice-paths";
import { InvoicesView } from "./invoices-view";

export const metadata: Metadata = { title: t("invoices.title") };

const LINK_BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-pill bg-brand px-4 font-semibold text-on-brand hover:bg-brand-hover";

/**
 * Invoices by view: Overdue, Open, Drafts, Paid and All. It opens with Overdue if there are any, otherwise with Open.
 * Cost: `DashboardLocations` for the location filter (#433), `InvoiceCounts` and `Invoices`; all at the same time when the address names the view, else `Invoices` after the others,
 * because the counts choose the view (#359).
 */
export default async function InvoicesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "invoice.read");
  // The open invoices due on one day, from the dashboard (PILOT-F7.D17).
  const due = typeof query[DUE_PARAM] === "string" && isCalendarDate(query[DUE_PARAM]) ? query[DUE_PARAM] : null;
  const named = due ? "open" : isInvoiceView(query[VIEW_PARAM]) ? query[VIEW_PARAM] : null;
  // The location of the dashboard's number or bar, or chosen on the list (#433).
  // The counts and the list ask for the location of the address at once; only if it is not one of the person's own do they ask again.
  // An id that is not a UUID is refused by the API, so it is not asked for.
  const value = query[LOCATION_FILTER_PARAM];
  const asked = typeof value === "string" && isUuid(value) ? value : null;
  const [choices, countsAsked, ofNamed] = await Promise.all([
    listLocations(context),
    runOperation(context, InvoiceCountsDocument, { locationId: asked }),
    named ? runOperation(context, InvoicesDocument, viewVariables(named, due, asked)) : null,
  ]);
  const locationId = locationFilterOf(query, choices);
  const counts = asked === locationId ? countsAsked : await runOperation(context, InvoiceCountsDocument, { locationId });
  const overdue = counts.overdue.totalCount ?? 0;
  const view = named ?? firstView(overdue);
  const first = (asked === locationId ? ofNamed : null) ?? (await runOperation(context, InvoicesDocument, viewVariables(view, named ? due : null, locationId)));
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
        key={`${view}-${due ?? ""}-${locationId ?? ""}`}
        slug={slug}
        view={view}
        due={due}
        locationId={locationId}
        choices={choices}
        initial={first.invoices}
        counts={{ overdue, open: counts.open.totalCount ?? 0, drafts: counts.drafts.totalCount ?? 0 }}
        zone={counts.tenant.timeZone}
        locations={counts.locations.nodes}
        now={new Date().getTime()}
      />
    </>
  );
}
