import type { Metadata } from "next";
import { TaxRatesDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { ratesByDay } from "@/modules/catalog/rules";
import { dateInZone } from "@/platform/time/zones";
import { t } from "@/ui/messages";
import { TaxView } from "./tax-view";

export const metadata: Metadata = { title: t("tax.title") };

/** The tax rate of the company, with an example, the rates that start later and the earlier rates. Cost: one operation. */
export default async function TaxPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "catalog.manage");
  const { taxRates, tenant } = await runOperation(context, TaxRatesDocument, {});
  const today = dateInZone(new Date(), tenant.timeZone);
  // The valid rate is the newest one that has started; a rate that starts later is listed apart, not as an earlier one (#167).
  const { current, upcoming, earlier } = ratesByDay(taxRates, today);
  return <TaxView current={current} upcoming={upcoming} earlier={earlier} today={today} country={tenant.country} currency={tenant.currency} />;
}
