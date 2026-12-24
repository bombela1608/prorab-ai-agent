import type { Metadata } from "next";
import { PaymentsDocument, PaymentsZoneDocument } from "@/generated/graphql/staff";
import { RECEIVED_PAYMENT_STATUSES } from "@/modules/reports/rules";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { daysFilterOf, locationFilterOf } from "../list-filters";
import { listLocations } from "../list-locations";
import { paymentsPeriodOf } from "./payment-model";
import { PaymentsView } from "./payments-view";

export const metadata: Metadata = { title: t("payments.title") };

/**
 * Payments, newest first, with date, customer, method, amount, status and who took the money. The revenue of the
 * dashboard opens the payments received on the days of its period at its location (#433), as `ownerDashboard` sums them.
 * Cost: `DashboardLocations`, `PaymentsZone` when the address names days, then `Payments`.
 */
export default async function PaymentsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "payment.read");
  const days = daysFilterOf(query);
  const [choices, zone] = await Promise.all([listLocations(context), days ? runOperation(context, PaymentsZoneDocument, {}).then((result) => result.tenant.timeZone) : null]);
  const locationId = locationFilterOf(query, choices);
  const period = days && zone ? paymentsPeriodOf(days, zone) : null;
  const variables = {
    ...(period ? { period, status: RECEIVED_PAYMENT_STATUSES as never } : {}),
    ...(locationId ? { locationId } : {}),
  };
  const first = await runOperation(context, PaymentsDocument, variables);
  return (
    <>
      <PageHeader title={t("payments.title")} />
      <PaymentsView
        key={`${days?.from ?? ""}:${days?.to ?? ""}:${locationId ?? ""}`}
        slug={slug}
        initial={first}
        variables={variables}
        days={period ? days : null}
        choices={choices}
        canTakeBack={context.session.can("payment.refund")}
      />
    </>
  );
}
