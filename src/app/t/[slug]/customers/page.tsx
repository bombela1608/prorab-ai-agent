import type { Metadata } from "next";
import { CustomerSettingDocument, CustomersDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { CustomersView, NewCustomerButton } from "./customers-view";

export const metadata: Metadata = { title: t("customers.title") };

/** Customers by name, with search by name, phone or email. Cost: two operations, `Customers` and `CustomerSetting`. */
export default async function CustomersPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const { search } = await searchParams;
  const context = await requireStaff(slug, "customer.read");
  const text = typeof search === "string" && search.trim() ? search.trim() : null;
  const [first, setting] = await Promise.all([runOperation(context, CustomersDocument, { search: text }), runOperation(context, CustomerSettingDocument, {})]);
  return (
    <>
      <PageHeader title={t("customers.title")} actions={<NewCustomerButton />} />
      <CustomersView initial={first.customers} search={text} country={setting.tenant.country} timeZone={setting.tenant.timeZone} />
    </>
  );
}
