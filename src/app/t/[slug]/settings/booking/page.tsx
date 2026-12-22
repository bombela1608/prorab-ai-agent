import type { Metadata } from "next";
import { BookingSettingsDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { cancellationOf } from "./booking-model";
import { BookingView } from "./booking-view";

export const metadata: Metadata = { title: t("booking.title") };

/**
 * Settings → Booking rules (PILOT-F8.6, #457): when a customer may cancel without cost, and what happens after that.
 * Cost: `BookingSettings`, one operation.
 */
export default async function BookingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "tenant.manage");
  const { settings, tenant } = await runOperation(context, BookingSettingsDocument, {});
  return (
    <>
      <PageHeader title={t("booking.title")} description={t("booking.description")} />
      <BookingView rule={cancellationOf(settings)} currency={tenant.currency} />
    </>
  );
}
