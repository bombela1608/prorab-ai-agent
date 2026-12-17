import type { Metadata } from "next";
import { TaxRatesDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { dateInZone } from "@/platform/time/zones";
import { t } from "@/ui/messages";
import { TaxView } from "./tax-view";

export const metadata: Metadata = { title: t("tax.title") };

/** The tax rate of the company, with an example and the earlier rates. Cost: one operation. */
export default async function TaxPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "catalog.manage");
  const { taxRates, tenant } = await runOperation(context, TaxRatesDocument, {});
  const today = dateInZone(new Date(), tenant.timeZone);
  const sorted = [...taxRates].sort((a, b) => b.validFrom.localeCompare(a.validFrom));
  // The valid rate is the newest one that has started; a rate that starts later is listed with the others.
  const current = sorted.find((rate) => rate.validFrom <= today) ?? sorted.at(-1) ?? null;
  return <TaxView current={current} others={sorted.filter((rate) => rate !== current)} today={today} country={tenant.country} currency={tenant.currency} />;
}
