"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { useClient } from "urql";
import { CustomerChoicesDocument, InvoiceSaveDocument, type InvoiceInput, type NewInvoiceOrderQuery, type NewInvoiceSettingQuery } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { newKey, useRunChange } from "@/ui/data/client";
import { describeFailure } from "@/ui/data/outcome";
import { EntityPicker, type EntityOption } from "@/ui/entity-picker";
import { formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { invoiceHref, newInvoiceHref } from "../invoice-paths";

type Order = NonNullable<NewInvoiceOrderQuery["order"]>;

/** Starts a draft: from an order with its lines that are not billed, or for a customer with one service. */
export function NewInvoice({ slug, setting, order, customerId }: { slug: string; setting: NewInvoiceSettingQuery; order: Order | null; customerId: string | null }) {
  const router = useRouter();
  const client = useClient();
  const run = useRunChange();
  const [customer, setCustomer] = useState<EntityOption | null>(null);
  const [serviceId, setServiceId] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // One key for this form: a second click, or a retry after a lost answer, saves the same draft once.
  const [key, setKey] = useState(newKey);
  const currency = setting.tenant.currency;
  const services = setting.catalogItems.nodes.filter((item) => !item.archivedAt);

  const create = async (input: InvoiceInput) => {
    setSaving(true);
    setProblem(null);
    const outcome = await run(InvoiceSaveDocument, { input }, "invoiceSave", key);
    // The button stays busy until the draft opens, so a click meanwhile makes no second draft of the same lines.
    if (outcome.kind === "ok") return router.push(invoiceHref(slug, (outcome.value as { id: string }).id));
    setSaving(false);
    // A refused save stored nothing; the corrected input is another request.
    if (outcome.kind === "refused") setKey(newKey());
    const failure = describeFailure(outcome);
    setProblem(failure.kind === "fields" ? failure.errors.map((error) => error.text).join(" ") : failure.kind === "message" ? failure.text : t("errors.unknown"));
  };

  const search = useCallback(
    async (text: string): Promise<EntityOption[]> => {
      const answer = await client.query(CustomerChoicesDocument, { search: text }).toPromise();
      return (answer.data?.customers.nodes ?? []).map((entry) => ({ id: entry.id, label: entry.displayName }));
    },
    [client],
  );

  if (order) {
    const open = order.lines.filter((line) => !line.isBilled);
    return (
      <section className="flex flex-col gap-4">
        {problem && (
          <Callout tone="danger" live>
            {problem}
          </Callout>
        )}
        <h2 className="text-lg font-semibold">
          {t("invoices.order", { number: order.number })} · {order.customer.displayName}
        </h2>
        {open.length === 0 ? (
          <p className="text-text-muted">{t("invoices.noUnbilled")}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {open.map((line) => (
              <li key={line.id}>
                {line.description} · {line.quantity} · {formatMoney(line.unitPrice.amount, line.unitPrice.currency)}
              </li>
            ))}
          </ul>
        )}
        <Button
          tone="primary"
          pending={saving}
          disabled={open.length === 0}
          onClick={() =>
            void create({ customerId: order.customer.id, orderId: order.id, kind: "FINAL", lines: open.map((line) => ({ orderLineId: line.id, quantity: line.quantity })) })
          }
        >
          {t("invoices.createDraft")}
        </Button>
      </section>
    );
  }

  const chosen = customer ?? (customerId ? { id: customerId, label: "" } : null);
  const service = services.find((item) => item.id === serviceId);
  return (
    <div className="flex flex-col gap-8">
      {problem && (
        <Callout tone="danger" live>
          {problem}
        </Callout>
      )}
      <section aria-labelledby="from-order" className="flex flex-col gap-2">
        <h2 id="from-order" className="text-lg font-semibold">
          {t("invoices.fromOrder")}
        </h2>
        {setting.orders.nodes.length === 0 ? (
          <p className="text-text-muted">{t("invoices.noUnbilled")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {setting.orders.nodes.map((entry) => (
              <li key={entry.id}>
                <Link href={newInvoiceHref(slug, { order: entry.id })} className="text-brand underline">
                  {entry.number} · {entry.customer.displayName} · {formatMoney(entry.total.amount, entry.total.currency)}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="for-customer" className="flex max-w-md flex-col gap-3">
        <h2 id="for-customer" className="text-lg font-semibold">
          {t("invoices.forCustomer")}
        </h2>
        {!customerId && <EntityPicker label={t("invoices.chooseCustomer")} placeholder={t("invoices.customerPlaceholder")} value={customer} search={search} onChange={setCustomer} />}
        <label className="flex flex-col gap-1">
          {t("invoices.addLine")}
          <select
            className="min-h-control-touch lg:min-h-control rounded-control border border-border-input bg-surface px-2 text-base"
            value={serviceId}
            onChange={(event) => setServiceId(event.target.value)}
          >
            <option value="">{t("invoices.chooseService")}</option>
            {services.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <Button
          tone="primary"
          pending={saving}
          disabled={!chosen || !service}
          onClick={() =>
            chosen &&
            service &&
            void create({
              customerId: chosen.id,
              kind: "STANDALONE",
              lines: [{ catalogItemId: service.id, quantity: "1", unitPrice: service.basePrice ? { amount: service.basePrice.amount, currency } : null }],
            })
          }
        >
          {t("invoices.createDraft")}
        </Button>
      </section>
    </div>
  );
}
