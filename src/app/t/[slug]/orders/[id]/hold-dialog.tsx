"use client";

import { useCallback, useMemo } from "react";
import { z } from "zod";
import { OrderHoldDocument, OrderReworkDocument, type HoldReason } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { useRunChange } from "@/ui/data/client";
import { Dialog } from "@/ui/dialog";
import { SelectField, TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { formatMoment } from "@/ui/format";
import { t } from "@/ui/messages";
import { openVisits, type Order } from "../order-actions";

/** Longest comment of a hold and reason of a rework, as REASON_MAX in src/modules/orders/commands.ts. */
const REASON_MAX = 2000;

/** The reasons of a hold, as HoldReason of the API; parts first, the most common wait. */
const HOLD_REASONS = ["PARTS", "PAYMENT", "CUSTOMER", "OTHER"] as const satisfies readonly HoldReason[];

const text = z.string().trim().max(REASON_MAX, t("errors.tooLongMax", { max: REASON_MAX }));
const holdSchema = z.object({ reason: z.enum(HOLD_REASONS), comment: text });
const reworkSchema = z.object({ reason: text.min(1, t("errors.required")) });

/** The reasons of a hold, in the words of the office. */
export const holdReasonText = (reason: string) => t(`orders.hold.reasons.${reason}` as never);

/**
 * Puts an order on hold with a reason (PILOT-F8.6). It lists first the visits that are cancelled with it, as the
 * server cancels the open visits of the order.
 */
export function HoldDialog({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: () => void }) {
  const run = useRunChange();
  const defaults = useMemo(() => ({ reason: HOLD_REASONS[0] as HoldReason, comment: "" }), []);
  const submit = useCallback(
    (values: z.infer<typeof holdSchema>, attempt: Attempt) => run(OrderHoldDocument, { id: order.id, reason: values.reason, comment: values.comment.trim() || null, version: attempt.version }, "orderHold", attempt.key),
    [run, order.id],
  );
  const visits = openVisits(order);
  const zone = order.location.timeZone;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t("orders.hold.title", { number: order.number })}>
      <Form
        id={`hold-${order.id}`}
        schema={holdSchema}
        defaultValues={defaults}
        version={order.version}
        submit={submit}
        onSaved={onDone}
        submitLabel={t("orders.hold.confirm")}
        secondaryActions={<Button onClick={onClose}>{t("common.cancel")}</Button>}
      >
        {visits.length > 0 ? (
          <div>
            <h3 className="mb-1 font-semibold">{t("orders.hold.visitsCancelled", { count: visits.length })}</h3>
            <ul className="flex flex-col gap-1">
              {visits.map((visit) => (
                <li key={visit.id}>
                  {t("orders.cancel.visit", { time: formatMoment(visit.startsAt, zone) })}
                  {visit.assignees.length > 0 && <span className="text-text-muted"> · {visit.assignees.map((employee) => employee.fullName).join(", ")}</span>}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p>{t("orders.hold.noVisits")}</p>
        )}
        <SelectField name="reason" label={t("orders.hold.reason")} options={HOLD_REASONS.map((reason) => ({ value: reason, label: holdReasonText(reason) }))} required />
        <TextField name="comment" label={t("orders.hold.comment")} hint={t("orders.hold.commentHint")} multiline />
      </Form>
    </Dialog>
  );
}

/** Opens a completed order again for rework (PILOT-F8.6): the reason is needed, and the order then needs a visit. */
export function ReworkDialog({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: () => void }) {
  const run = useRunChange();
  const defaults = useMemo(() => ({ reason: "" }), []);
  const submit = useCallback(
    (values: z.infer<typeof reworkSchema>, attempt: Attempt) => run(OrderReworkDocument, { id: order.id, reason: values.reason.trim(), version: attempt.version }, "orderRework", attempt.key),
    [run, order.id],
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={t("orders.rework.title", { number: order.number })}>
      <Form
        id={`rework-${order.id}`}
        schema={reworkSchema}
        defaultValues={defaults}
        version={order.version}
        submit={submit}
        onSaved={onDone}
        submitLabel={t("orders.rework.confirm")}
        secondaryActions={<Button onClick={onClose}>{t("common.cancel")}</Button>}
      >
        <p>{t("orders.rework.consequence")}</p>
        <TextField name="reason" label={t("orders.rework.reason")} multiline required />
      </Form>
    </Dialog>
  );
}
