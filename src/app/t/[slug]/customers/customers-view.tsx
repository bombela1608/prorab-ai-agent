"use client";

import { Plus, Users } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { CustomersDocument, type CustomersQuery } from "@/generated/graphql/staff";
import { AvatarName } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection } from "@/ui/data/client";
import { useCan, useShell } from "@/ui/data/shell";
import { EmptyState } from "@/ui/empty-state";
import { FilterBar, searchFilter, useUrlFilters } from "@/ui/filter-bar";
import { contactText, formatAddress, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { useToast } from "@/ui/toast";
import { CustomerDrawer, type Customer } from "./customer-form";
import { customerHref, customerImportHref, NEW_CUSTOMER_PARAM } from "./customer-paths";

const FILTERS = [searchFilter("search", t("customers.searchLabel"), t("customers.searchPlaceholder"))];

const primary = (customer: Customer, kind: string) => {
  const contact = customer.contacts.find((one) => one.kind === kind && one.isPrimary);
  return contact ? contactText(contact) : "—";
};

const COLUMNS: Column<Customer>[] = [
  { key: "name", header: t("customers.name"), cell: (customer) => <AvatarName name={customer.displayName} />, primary: true },
  { key: "phone", header: t("customers.phone"), cell: (customer) => primary(customer, "PHONE") },
  { key: "email", header: t("customers.email"), cell: (customer) => primary(customer, "EMAIL") },
  { key: "address", header: t("customers.addressColumn"), cell: (customer) => (customer.addresses[0] ? formatAddress(customer.addresses[0].address) : "—") },
  { key: "balance", header: t("customers.balance"), cell: (customer) => formatMoney(customer.balance.amount, customer.balance.currency), numeric: true },
];

/** The title of the list with "New customer" and, in the menu, "Import customers". Both need customer.manage. */
export function CustomersHeader() {
  const can = useCan("customer.manage");
  const { slug } = useShell();
  const router = useRouter();
  return (
    <PageHeader
      title={t("customers.title")}
      actions={<NewCustomerButton />}
      more={can ? [{ label: t("customers.import.open"), onSelect: () => router.push(customerImportHref(slug)) }] : undefined}
    />
  );
}

/** Opens the form of a new customer. Hidden without customer.manage. */
export function NewCustomerButton() {
  const can = useCan("customer.manage");
  const pathname = usePathname();
  const params = useSearchParams();
  if (!can) return null;
  return (
    <Button
      tone="primary"
      icon={<Plus aria-hidden size={16} />}
      onClick={() => {
        const next = new URLSearchParams(params.toString());
        next.set(NEW_CUSTOMER_PARAM, "1");
        window.history.pushState(null, "", `${pathname}?${next}`);
      }}
    >
      {t("customers.new")}
    </Button>
  );
}

/** The customers of the company, without archived ones. A row opens the page of the customer. */
export function CustomersView({ initial, search, country }: { initial: CustomersQuery["customers"]; search: string | null; country: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const toast = useToast();
  const shell = useShell();
  const canManage = useCan("customer.manage");
  const filters = useUrlFilters(FILTERS);
  const variables = useMemo(() => ({ search }), [search]);
  const pick = useCallback((result: CustomersQuery) => result.customers, []);
  const { nodes, hasNextPage, loadMore, loadingMore, error } = useConnection(CustomersDocument, initial, variables, pick);
  const creating = canManage && params.get(NEW_CUSTOMER_PARAM) !== null;

  const close = () => {
    const next = new URLSearchParams(params.toString());
    next.delete(NEW_CUSTOMER_PARAM);
    const query = next.toString();
    window.history.pushState(null, "", query ? `${pathname}?${query}` : pathname);
  };

  return (
    <>
      <FilterBar state={filters} />
      <DataTable
        caption={t("customers.title")}
        columns={COLUMNS}
        rows={nodes}
        hasNextPage={hasNextPage}
        onLoadMore={loadMore}
        loadingMore={loadingMore}
        loading={filters.pending}
        onOpen={(customer) => router.push(customerHref(shell.slug, customer.id))}
        filtersActive={filters.activeCount > 0}
        error={error ? { reference: error.kind === "failed" ? error.requestId : null, onRetry: loadMore } : null}
        empty={<EmptyState icon={<Users size={32} />} title={t("customers.empty")} description={t("customers.emptyHint")} action={<NewCustomerButton />} />}
        noResults={<EmptyState title={t("customers.noResults")} action={<Button onClick={filters.clear}>{t("common.clearFilters")}</Button>} />}
      />
      {creating && (
        <CustomerDrawer
          slug={shell.slug}
          customer={null}
          country={country}
          onClose={close}
          onSaved={(saved) => {
            toast({ tone: "success", message: t("customers.added", { name: saved.displayName }) });
            router.push(customerHref(shell.slug, saved.id));
          }}
        />
      )}
    </>
  );
}
