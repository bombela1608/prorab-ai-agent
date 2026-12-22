import type { Metadata } from "next";
import Link from "next/link";
import { PaymentsDocument, PaymentsFilterDocument, PaymentsLocationsDocument, type PaymentStatus } from "@/generated/graphql/staff";
import { RECEIVED_PAYMENT_STATUSES } from "@/modules/reports/rules";
import { requireStaff, runOperation } from "@/platform/pages";
import { formatCalendarDate } from "@/ui/format";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { paymentsHref, receivedOf } from "./payment-filter";
import { PaymentsView } from "./payments-view";

export const metadata: Metadata = { title: t("payments.title") };

/**
 * Payments, newest first, with date, customer, method, amount, status and who took the money. From Revenue of the first
 * screen (PILOT-F7.D25) only those received on the days of the address, at its location, as the dashboard counts them.
 * Cost: `Payments`; with days in the address also `PaymentsFilter`, and `PaymentsLocations` with a location.
 */
export default async function PaymentsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "payment.read");
  const asked = query.from || query.to ? receivedOf(query, (await runOperation(context, PaymentsFilterDocument, {})).tenant.timeZone) : null;
  const variables = asked ? { status: RECEIVED_PAYMENT_STATUSES as PaymentStatus[], period: asked.period, locationId: asked.locationId } : {};
  const first = await runOperation(context, PaymentsDocument, variables);
  const locationName =
    asked?.locationId && context.session.can("location.read")
      ? ((await runOperation(context, PaymentsLocationsDocument, {})).locations.nodes.find((location) => location.id === asked.locationId)?.name ?? null)
      : null;
  const days = asked ? { from: formatCalendarDate(asked.from), to: formatCalendarDate(asked.to) } : null;
  return (
    <>
      <PageHeader title={t("payments.title")} />
      {asked && days && (
        <p className="mb-3 flex flex-wrap items-center gap-x-3">
          <span className="font-medium">
            {asked.locationId ? t("payments.receivedAt", { ...days, location: locationName ?? t("payments.oneLocation") }) : t("payments.received", days)}
          </span>
          <Link href={paymentsHref(slug)} className="inline-flex min-h-control-touch items-center text-sm font-medium text-brand underline lg:min-h-control">
            {t("payments.all")}
          </Link>
        </p>
      )}
      <PaymentsView initial={first} variables={variables} filtered={asked !== null} canTakeBack={context.session.can("payment.refund")} />
    </>
  );
}
