"use client";

import { ArrowLeftRight } from "lucide-react";
import { useState } from "react";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { EntityPicker, type EntityOption } from "@/ui/entity-picker";
import { t } from "@/ui/messages";
import type { Customer } from "../customer-form";
import { mergeRows, mergeWarning, type MergeSide } from "./merge-rows";

/** A customer found by the search of the dialog. */
export type MergeOption = EntityOption & { customer: Customer };

const sideOf = (customer: Customer, orders: number | null): MergeSide => ({ ...customer, orders });

/**
 * The dialog of "Merge" (PILOT-F7, Customers), without the API: choose the other customer, see both side by side with
 * what moves and which values stay, swap which one stays, and merge. It says that this cannot be undone. A refusal of
 * the server shows in the dialog, which stays open. CustomerMerge gives it the API.
 */
export function MergeDialog({
  current,
  currentOrders,
  search,
  ordersOf,
  merge,
  onClose,
}: {
  current: Customer;
  /** The number of orders of this customer, or null for a person who may not read orders. */
  currentOrders: number | null;
  search: (text: string) => Promise<MergeOption[]>;
  /** The number of orders of the other customer, or null for a person who may not read orders. */
  ordersOf: (customerId: string) => Promise<number | null>;
  /** Merges and answers null, or the text of the refusal. */
  merge: (source: Customer, target: Customer) => Promise<string | null>;
  onClose: () => void;
}) {
  const [other, setOther] = useState<MergeOption | null>(null);
  const [otherOrders, setOtherOrders] = useState<number | null>(null);
  // The customer of this page stays unless the person swaps the two.
  const [currentStays, setCurrentStays] = useState(true);
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const choose = async (option: EntityOption | null) => {
    setOther(option as MergeOption | null);
    setOtherOrders(null);
    setRefusal(null);
    if (option) setOtherOrders(await ordersOf(option.id));
  };

  const here = sideOf(current, currentOrders);
  const there = other ? sideOf(other.customer, otherOrders) : null;
  const pair = there ? (currentStays ? { stays: here, merged: there } : { stays: there, merged: here }) : null;

  const run = async () => {
    if (!pair || !other) return;
    setPending(true);
    setRefusal(null);
    const [source, target] = currentStays ? [other.customer, current] : [current, other.customer];
    const answer = await merge(source, target);
    setPending(false);
    if (answer !== null) setRefusal(answer);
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
          <Button tone="danger" pending={pending} disabledReason={pair ? undefined : t("customers.merge.otherHint")} onClick={() => void run()}>
            {t("customers.merge.confirm")}
          </Button>
        </>
      }
    >
      <EntityPicker label={t("customers.merge.other")} placeholder={t("customers.merge.otherHint")} value={other} search={search} onChange={(option) => void choose(option)} />
      {pair && (
        <>
          {/* Fixed columns that wrap long values, so the three columns fit on a phone of 320 px. */}
          <table className="mt-4 w-full table-fixed text-sm [overflow-wrap:anywhere]">
            <caption className="sr-only">{t("customers.merge.comparison")}</caption>
            <colgroup>
              <col className="w-1/4" />
              <col />
              <col />
            </colgroup>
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
      {refusal && (
        <p role="alert" className="mt-4 rounded-md border border-danger p-3 text-sm text-danger">
          {refusal}
        </p>
      )}
    </Dialog>
  );
}
