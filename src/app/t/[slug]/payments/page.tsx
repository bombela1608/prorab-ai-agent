import type { Metadata } from "next";
import { PaymentsDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { PaymentsView } from "./payments-view";

export const metadata: Metadata = { title: t("payments.title") };

/** Payments, newest first, with date, customer, method, amount, status and who took the money. Cost: `Payments`. */
export default async function PaymentsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "payment.read");
  const first = await runOperation(context, PaymentsDocument, {});
  return (
    <>
      <PageHeader title={t("payments.title")} />
      <PaymentsView slug={slug} initial={first} canTakeBack={context.session.can("payment.refund")} />
    </>
  );
}
