"use client";

import { Plus, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { InvoiceSaveDocument, type InvoiceInput } from "@/generated/graphql/staff";
import { calculatePrice } from "@/modules/catalog/pricing";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { newKey, useRunChange } from "@/ui/data/client";
import { describeFailure } from "@/ui/data/outcome";
import { formatMoney, moneyText, parseMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import type { Invoice } from "../invoice-model";

/** A line of the draft as typed: amounts like 140.00. Order lines keep their link, so the order line stays billed. */
export interface DraftLine {
  key: string;
  orderLineId: string | null;
  catalogItemId: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
  discount: string;
}

const SERVICE_PREFIX = "service:";
const FREE_TEXT = "free";

/** The lines of a draft as the editor starts with them. */
export function draftLines(invoice: Invoice): DraftLine[] {
  return invoice.lines.map((line) => ({
    key: line.id,
    orderLineId: line.orderLineId ?? null,
    catalogItemId: line.catalogItem?.id ?? null,
    description: line.description,
    quantity: line.quantity,
    unitPrice: moneyText(line.unitPrice.amount),
    discount: line.discount ? moneyText(line.discount.amount) : "",
  }));
}

/** The lines as InvoiceInput takes them, or null for a line whose numbers are not valid yet. */
export function lineInputs(lines: DraftLine[], currency: string): InvoiceInput["lines"] | null {
  const inputs = lines.map((line) => {
    const price = parseMoney(line.unitPrice);
    const discount = line.discount.trim() ? parseMoney(line.discount) : "0";
    if (price === null || discount === null || !/^\d+(\.\d{1,4})?$/.test(line.quantity.trim())) return null;
    return {
      orderLineId: line.orderLineId,
      catalogItemId: line.orderLineId ? null : line.catalogItemId,
      description: line.description.trim() || null,
      quantity: line.quantity.trim(),
      unitPrice: { amount: price, currency },
      discount: discount === "0" ? null : { amount: discount, currency },
    };
  });
  return inputs.every((input) => input !== null) ? inputs : null;
}

/** Edits the lines of a draft: quantity, price and discount, removing lines, and adding a service or other work. */
export function DraftEditor({
  invoice,
  services,
  currency,
  onCancel,
  onSaved,
}: {
  invoice: Invoice;
  services: { id: string; name: string; basePrice?: { amount: string } | null }[];
  currency: string;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const id = useId();
  const run = useRunChange();
  const [lines, setLines] = useState(() => draftLines(invoice));
  const [adding, setAdding] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const counter = useRef(0);
  const set = (key: string, change: Partial<DraftLine>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...change } : line)));
  const inputs = lineInputs(lines, currency);
  // The totals as the server will price them; tax follows on issue with the same rule.
  const totals = inputs
    ? calculatePrice(
        inputs.map((input) => ({
          quantity: String(input.quantity),
          unitPrice: BigInt(String(input.unitPrice!.amount)),
          discount: BigInt(String(input.discount?.amount ?? 0)),
          taxRate: "0",
        })),
      )
    : null;

  const add = () => {
    if (!adding) return;
    counter.current += 1;
    const service = adding.startsWith(SERVICE_PREFIX) ? services.find((item) => item.id === adding.slice(SERVICE_PREFIX.length)) : null;
    setLines((current) => [
      ...current,
      {
        key: `new-${counter.current}`,
        orderLineId: null,
        catalogItemId: service?.id ?? null,
        description: service?.name ?? "",
        quantity: "1",
        unitPrice: service?.basePrice ? moneyText(service.basePrice.amount) : "",
        discount: "",
      },
    ]);
    setAdding("");
  };

  const save = async () => {
    if (!inputs) return setProblem(t("errors.fixFields"));
    setSaving(true);
    setProblem(null);
    const input: InvoiceInput = { customerId: invoice.customer.id, orderId: invoice.order?.id ?? null, kind: invoice.kind, lines: inputs };
    const outcome = await run(InvoiceSaveDocument, { id: invoice.id, input, version: invoice.version }, "invoiceSave", newKey());
    setSaving(false);
    if (outcome.kind === "ok") return onSaved();
    const failure = describeFailure(outcome);
    setProblem(failure.kind === "fields" ? failure.errors.map((error) => error.text).join(" ") : failure.kind === "message" ? failure.text : t("errors.unknown"));
  };

  const field = "min-h-control-touch lg:min-h-control w-full rounded-control border border-border-input bg-surface px-2 text-base";
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {t("invoices.lines")}
      </h2>
      {problem && (
        <Callout tone="danger" live>
          {problem}
        </Callout>
      )}
      {lines.map((line, index) => (
        <div key={line.key} className="grid grid-cols-2 items-end gap-2 rounded-card border border-border p-3 sm:grid-cols-[minmax(0,3fr)_5rem_7rem_7rem_auto]">
          <label className="col-span-2 flex flex-col gap-1 text-sm sm:col-span-1">
            {t("invoices.description")}
            <input className={field} value={line.description} readOnly={line.orderLineId !== null} onChange={(event) => set(line.key, { description: event.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t("invoices.quantity")}
            <input className={field} inputMode="decimal" value={line.quantity} onChange={(event) => set(line.key, { quantity: event.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t("invoices.price")}
            <input className={field} inputMode="decimal" value={line.unitPrice} onChange={(event) => set(line.key, { unitPrice: event.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {t("invoices.discount")}
            <input className={field} inputMode="decimal" value={line.discount} onChange={(event) => set(line.key, { discount: event.target.value })} />
          </label>
          <Button
            tone="quiet"
            icon={<Trash2 aria-hidden size={18} />}
            aria-label={t("invoices.removeLine", { name: line.description || String(index + 1) })}
            onClick={() => setLines((current) => current.filter((entry) => entry.key !== line.key))}
          />
        </div>
      ))}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm">
          {t("invoices.addLine")}
          <select className={field} value={adding} onChange={(event) => setAdding(event.target.value)}>
            <option value="">—</option>
            {services.map((service) => (
              <option key={service.id} value={`${SERVICE_PREFIX}${service.id}`}>
                {service.name}
              </option>
            ))}
            <option value={FREE_TEXT}>{t("invoices.freeText")}</option>
          </select>
        </label>
        <Button icon={<Plus aria-hidden size={18} />} onClick={add} disabled={!adding}>
          {t("invoices.addLine")}
        </Button>
      </div>
      {totals && (
        <p className="text-right font-semibold">
          {t("invoices.totalBeforeTax")}: {formatMoney(totals.subtotal, currency)}
        </p>
      )}
      <div className="flex gap-2">
        <Button onClick={onCancel}>{t("invoices.cancel")}</Button>
        <Button tone="primary" pending={saving} onClick={() => void save()}>
          {t("invoices.save")}
        </Button>
      </div>
    </section>
  );
}
