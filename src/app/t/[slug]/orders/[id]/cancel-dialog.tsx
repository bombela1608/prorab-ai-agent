"use client";

import { useCallback, useMemo } from "react";
import { useWatch } from "react-hook-form";
import { z } from "zod";
import { OrderCancelDocument, OrderCustomerCancelDocument, OrderDeclineDocument } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { useRunChange } from "@/ui/data/client";
import { Dialog } from "@/ui/dialog";
import { SelectField, TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { formatMoment, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { cancelChoices, openVisits, type Order } from "../order-actions";

/** Longest reason. See "Texts" in docs/milestones/README.md#values. */
const REASON_MAX = 2000;

const schema = z
  .object({ who: z.enum(["customer", "company"]), reason: z.string().trim().max(REASON_MAX, t("errors.tooLongMax", { max: REASON_MAX })) })
  .refine((values) => values.who === "customer" || values.reason !== "", { message: t("errors.required"), path: ["reason"] });

/** The money taken for the order, which has to be given back by hand in the MVP. */
function MoneyTaken({ order }: { order: Order }) {
  const taken = order.payments.filter((payment) => payment.status === "SUCCEEDED");
  if (taken.length === 0) return null;
  const sum = taken.reduce((all, payment) => all + BigInt(payment.amount.amount), BigInt(0));
  return <Callout tone="warning">{t("orders.cancel.moneyTaken", { amount: formatMoney(sum.toString(), taken[0].amount.currency) })}</Callout>;
}

function ReasonHint() {
  const who = useWatch({ name: "who" }) as string;
  return <p className="-mt-2 text-sm text-text-muted">{who === "customer" ? t("orders.cancel.customerHint") : t("orders.cancel.companyHint")}</p>;
}

/**
 * Cancelling an order: who cancels, the customer or the company, and why. It names the visits that are cancelled with
 * it and the money that was taken. After the first visit has started, only the company can be chosen.
 */
export function CancelDialog({ order, can, onClose, onDone }: { order: Order; can: (permission: string) => boolean; onClose: () => void; onDone: () => void }) {
  const run = useRunChange();
  const choices = cancelChoices(order, can);
  const options = [...(choices.customer ? [{ value: "customer", label: t("orders.cancel.customer") }] : []), ...(choices.company ? [{ value: "company", label: t("orders.cancel.company") }] : [])];
  const defaults = useMemo(() => ({ who: (choices.customer ? "customer" : "company") as "customer" | "company", reason: "" }), [choices.customer]);
  const zone = order.location.timeZone;
  const submit = useCallback(
    (values: z.infer<typeof schema>, attempt: Attempt) => {
      const reason = values.reason.trim();
      if (values.who === "customer") return run(OrderCustomerCancelDocument, { id: order.id, reason: reason || null, version: attempt.version }, "orderCustomerCancel", attempt.key);
      if (choices.company === "declined") return run(OrderDeclineDocument, { id: order.id, reason, version: attempt.version }, "orderDecline", attempt.key);
      return run(OrderCancelDocument, { id: order.id, reason, version: attempt.version }, "orderCancel", attempt.key);
    },
    [run, order.id, choices.company],
  );
  const visits = openVisits(order);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} destructive title={t("orders.cancel.title", { number: order.number })}>
      <Form
        id={`cancel-${order.id}`}
        schema={schema}
        defaultValues={defaults}
        version={order.version}
        submit={submit}
        onSaved={onDone}
        submitLabel={t("orders.cancel.confirm")}
        secondaryActions={<Button onClick={onClose}>{t("orders.cancel.keep")}</Button>}
      >
        <SelectField name="who" label={t("orders.cancel.who")} options={options} required />
        <ReasonHint />
        <TextField name="reason" label={t("orders.cancel.reason")} multiline />
        {visits.length > 0 && (
          <div>
            <h3 className="mb-1 font-semibold">{t("orders.cancel.visitsToo")}</h3>
            <ul className="flex flex-col gap-1">
              {visits.map((visit) => (
                <li key={visit.id}>
                  {t("orders.cancel.visit", { time: formatMoment(visit.startsAt, zone) })}
                  {visit.assignees.length > 0 && <span className="text-text-muted"> · {visit.assignees.map((employee) => employee.fullName).join(", ")}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <MoneyTaken order={order} />
      </Form>
    </Dialog>
  );
}
