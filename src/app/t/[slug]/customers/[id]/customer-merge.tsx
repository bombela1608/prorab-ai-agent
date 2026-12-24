"use client";

import { useCallback } from "react";
import { useClient } from "urql";
import { CustomerMergeDocument, CustomerOrdersDocument, CustomersDocument } from "@/generated/graphql/staff";
import { newKey, useRunChange } from "@/ui/data/client";
import { describeFailure } from "@/ui/data/outcome";
import { contactText } from "@/ui/format";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import type { Customer } from "../customer-form";
import { MergeDialog, type MergeOption } from "./customer-merge-dialog";

/**
 * "Merge" of the customer page (PILOT-F7, Customers): MergeDialog with the API. The server asks for customer.manage
 * with the range "all". Cost: the search of customers, and the count of the other one's orders.
 */
export function CustomerMerge({
  current,
  currentOrders,
  canReadOrders,
  onClose,
  onMerged,
}: {
  current: Customer;
  /** The number of orders of this customer, or null for a person who may not read orders. */
  currentOrders: number | null;
  canReadOrders: boolean;
  onClose: () => void;
  /** Called with the id of the customer that stays. */
  onMerged: (targetId: string) => void;
}) {
  const client = useClient();
  const run = useRunChange();
  const toast = useToast();

  const search = useCallback(
    async (text: string) => {
      const result = await client.query(CustomersDocument, { search: text || null }, { requestPolicy: "network-only" }).toPromise();
      return (result.data?.customers.nodes ?? [])
        .filter((customer) => customer.id !== current.id)
        .map((customer): MergeOption => ({ id: customer.id, label: customer.displayName, detail: customer.contacts[0] ? contactText(customer.contacts[0]) : null, customer }));
    },
    [client, current.id],
  );

  const ordersOf = async (customerId: string) => {
    if (!canReadOrders) return null;
    const result = await client.query(CustomerOrdersDocument, { customerId }, { requestPolicy: "network-only" }).toPromise();
    return result.data?.orders.totalCount ?? null;
  };

  const merge = async (source: Customer, target: Customer) => {
    const outcome = await run(CustomerMergeDocument, { sourceId: source.id, targetId: target.id }, "customerMerge", newKey());
    if (outcome.kind === "ok") {
      toast({ tone: "success", message: t("customers.merge.merged", { source: source.displayName, target: target.displayName }) });
      onMerged(target.id);
      return null;
    }
    const failure = describeFailure(outcome);
    return failure.kind === "message" ? failure.text : t("errors.conflictTitle");
  };

  return <MergeDialog current={current} currentOrders={currentOrders} search={search} ordersOf={ordersOf} merge={merge} onClose={onClose} />;
}
