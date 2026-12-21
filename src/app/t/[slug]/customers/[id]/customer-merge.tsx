"use client";

import { ArrowLeftRight } from "lucide-react";
import { useCallback, useState } from "react";
import { useClient } from "urql";
import { CustomerMergeDocument, CustomerOrdersDocument, CustomersDocument } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { newKey, useRunChange } from "@/ui/data/client";
import { describeFailure } from "@/ui/data/outcome";
import { Dialog } from "@/ui/dialog";
import { EntityPicker, type EntityOption } from "@/ui/entity-picker";
import { contactText } from "@/ui/format";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import type { Customer } from "../customer-form";
import { mergeRows, mergeWarning, type MergeSide } from "./merge-rows";

type Picked = EntityOption & { customer: Customer };

const sideOf = (customer: Customer, orders: number | null): MergeSide => ({ ...customer, orders });

/**
 * "Merge" of the customer page (PILOT-F7, Customers): choose the other customer, see both side by side with what moves
 * and which values stay, swap which one stays, and merge. It says that this cannot be undone. The server asks for
 * customer.manage with the range "all". Cost: the search of customers, and the count of the other one's orders.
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
  const [other, setOther] = useState<Picked | null>(null);
  const [otherOrders, setOtherOrders] = useState<number | null>(null);
  // The customer of this page stays unless the person swaps the two.
  const [currentStays, setCurrentStays] = useState(true);
  const [pending, setPending] = useState(false);

  const search = useCallback(
    async (text: string) => {
      const result = await client.query(CustomersDocument, { search: text || null }, { requestPolicy: "network-only" }).toPromise();
      return (result.data?.customers.nodes ?? [])
        .filter((customer) => customer.id !== current.id)
        .map((customer): Picked => ({ id: customer.id, label: customer.displayName, detail: customer.contacts[0] ? contactText(customer.contacts[0]) : null, customer }));
    },
    [client, current.id],
  );

  const choose = async (option: EntityOption | null) => {
    setOther(option as Picked | null);
    setOtherOrders(null);
    if (!option || !canReadOrders) return;
    const result = await client.query(CustomerOrdersDocument, { customerId: option.id }, { requestPolicy: "network-only" }).toPromise();
    setOtherOrders(result.data?.orders.totalCount ?? null);
  };

  const here = sideOf(current, currentOrders);
  const there = other ? sideOf(other.customer, otherOrders) : null;
  const pair = there ? (currentStays ? { stays: here, merged: there } : { stays: there, merged: here }) : null;

  const merge = async () => {
    if (!pair) return;
    setPending(true);
    const outcome = await run(CustomerMergeDocument, { sourceId: pair.merged.id, targetId: pair.stays.id }, "customerMerge", newKey());
    setPending(false);
    if (outcome.kind === "ok") {
      toast({ tone: "success", message: t("customers.merge.merged", { source: pair.merged.displayName, target: pair.stays.displayName }) });
      return onMerged(pair.stays.id);
    }
    const failure = describeFailure(outcome);
    toast({ tone: "danger", message: failure.kind === "message" ? failure.text : t("errors.conflictTitle") });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("customers.merge.title")}
      destructive
      actions={
        <>
          <Button onClick={onClose}>{t("customers.merge.cancel")}</Button>
          <Button tone="danger" pending={pending} disabledReason={pair ? undefined : t("customers.merge.otherHint")} onClick={() => void merge()}>
            {t("customers.merge.confirm")}
          </Button>
        </>
      }
    >
      <EntityPicker label={t("customers.merge.other")} placeholder={t("customers.merge.otherHint")} value={other} search={search} onChange={(option) => void choose(option)} />
      {pair && (
        <>
          <table className="mt-4 w-full text-sm">
            <caption className="sr-only">{t("customers.merge.comparison")}</caption>
            <thead>
              <tr className="text-left">
                <th scope="col" className="py-1 pr-2">
                  <span className="sr-only">{t("customers.merge.field")}</span>
                </th>
                <th scope="col" className="py-1 pr-2 font-semibold">
                  {t("customers.merge.stays")}
                </th>
                <th scope="col" className="py-1 font-semibold">
                  {t("customers.merge.mergedIn")}
                </th>
              </tr>
            </thead>
            <tbody>
              {mergeRows(pair.stays, pair.merged).map((row) => (
                <tr key={row.key} className="border-t border-border align-top">
                  <th scope="row" className="py-2 pr-2 text-left font-normal text-text-muted">
                    {row.label}
                  </th>
                  <td className="py-2 pr-2">{row.stays}</td>
                  <td className="py-2">{row.merged}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Button className="mt-3" icon={<ArrowLeftRight aria-hidden size={16} />} onClick={() => setCurrentStays((value) => !value)}>
            {t("customers.merge.swap")}
          </Button>
          <p className="mt-4 font-medium text-danger">{mergeWarning(pair.stays, pair.merged)}</p>
        </>
      )}
    </Dialog>
  );
}
