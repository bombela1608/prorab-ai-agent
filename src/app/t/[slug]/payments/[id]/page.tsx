import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PaymentPageDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PaymentView } from "./payment-view";

export const metadata: Metadata = { title: t("payments.title") };

/**
 * One payment (PILOT-F5): where its money went, what was given back of it, and a refund from each of its invoices.
 * Cost: `PaymentPage`, one query; the credit of the customer in it is one more read of the payments of the customer.
 */
export default async function PaymentPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const context = await requireStaff(slug, "payment.read");
  const data = await runOperation(context, PaymentPageDocument, { id });
  if (!data.payment) notFound();
  const can = (permission: string) => context.session.can(permission);
  return (
    <PaymentView
      key={data.payment.version}
      slug={slug}
      payment={data.payment}
      zone={data.tenant.timeZone}
      can={{ refund: can("payment.refund"), invoices: can("invoice.read"), customer: can("customer.read") }}
    />
  );
}
