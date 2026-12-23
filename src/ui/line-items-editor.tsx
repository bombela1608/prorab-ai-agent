"use client";

import { Plus, Trash2 } from "lucide-react";
import { useId } from "react";
import { Button } from "./button";
import { formatMoney } from "./format";
import { t } from "./messages";

export interface LineDraft {
  key: string;
  itemId: string;
  quantity: string;
  /** Empty: the price of the service. */
  unitPrice: string;
  /** Empty: no discount. */
  discount: string;
}

export interface LineChoice {
  id: string;
  name: string;
  /** In cents. */
  price: string | null;
}

/**
 * The lines of a document: a service, quantity, price and discount each, and the total of each line from the server's
 * price. Prices and discounts are typed like amounts, such as 140.00. See docs/ui/components.md#lineitemseditor.
 */
export function LineItemsEditor({
  label,
  lines,
  choices,
  currency,
  totals,
  errors,
  onChange,
  newKey,
}: {
  label: string;
  lines: LineDraft[];
  choices: LineChoice[];
  currency: string;
  /** The total of each line in cents, by key, once priced. */
  totals: Record<string, string>;
  /** Messages at lines, by key. */
  errors: Record<string, string>;
  onChange: (lines: LineDraft[]) => void;
  newKey: () => string;
}) {
  const id = useId();
  const set = (key: string, change: Partial<LineDraft>) => onChange(lines.map((line) => (line.key === key ? { ...line, ...change } : line)));
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 text-lg font-semibold">{label}</legend>
      {lines.map((line, index) => {
        const base = `${id}-${line.key}`;
        const choice = choices.find((entry) => entry.id === line.itemId);
        return (
          <div key={line.key} className="grid grid-cols-2 items-end gap-2 rounded-card border border-border p-3 sm:grid-cols-[minmax(0,3fr)_5rem_7rem_7rem_6rem_auto] sm:border-0 sm:p-0">
            <div className="col-span-2 flex flex-col gap-1 sm:col-span-1">
              <label htmlFor={`${base}-item`} className="text-sm font-medium">
                {t("lines.service", { number: index + 1 })}
              </label>
              <select id={`${base}-item`} value={line.itemId} onChange={(event) => set(line.key, { itemId: event.target.value })} className="min-h-control-touch lg:min-h-control rounded-control border border-border-input bg-surface px-3">
                <option value="">{t("lines.choose")}</option>
                {choices.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={`${base}-quantity`} className="text-sm font-medium">
                {t("lines.quantity")}
              </label>
              <input id={`${base}-quantity`} inputMode="decimal" value={line.quantity} onChange={(event) => set(line.key, { quantity: event.target.value })} className="min-h-control-touch lg:min-h-control rounded-control border border-border-input bg-surface px-3" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={`${base}-price`} className="text-sm font-medium">
                {t("lines.price")}
              </label>
              <input
                id={`${base}-price`}
                inputMode="decimal"
                value={line.unitPrice}
                placeholder={choice?.price ? formatMoney(choice.price, currency) : ""}
                onChange={(event) => set(line.key, { unitPrice: event.target.value })}
                className="min-h-control-touch lg:min-h-control rounded-control border border-border-input bg-surface px-3"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={`${base}-discount`} className="text-sm font-medium">
                {t("lines.discount")}
              </label>
              <input id={`${base}-discount`} inputMode="decimal" value={line.discount} onChange={(event) => set(line.key, { discount: event.target.value })} className="min-h-control-touch lg:min-h-control rounded-control border border-border-input bg-surface px-3" />
            </div>
            {/* On a phone the total and the remove button share the cell beside the discount; wider, each has its column (#276). */}
            <div className="flex items-center justify-end gap-2 sm:contents">
              <p className="min-h-control-touch lg:min-h-control content-center text-right font-medium" aria-live="polite">
                <span className="sr-only">{t("lines.total")} </span>
                {/* Nothing until the line has a total: quieter than a dash on a narrow screen (#276). */}
                {totals[line.key] ? formatMoney(totals[line.key], currency) : null}
              </p>
              <Button tone="quiet" aria-label={t("lines.remove", { number: index + 1 })} icon={<Trash2 aria-hidden size={16} />} onClick={() => onChange(lines.filter((entry) => entry.key !== line.key))} />
            </div>
            {errors[line.key] && <p className="col-span-full text-sm font-medium text-danger">{errors[line.key]}</p>}
          </div>
        );
      })}
      <div>
        <Button tone="quiet" icon={<Plus aria-hidden size={16} />} onClick={() => onChange([...lines, { key: newKey(), itemId: "", quantity: "1", unitPrice: "", discount: "" }])}>
          {t("lines.add")}
        </Button>
      </div>
    </fieldset>
  );
}
