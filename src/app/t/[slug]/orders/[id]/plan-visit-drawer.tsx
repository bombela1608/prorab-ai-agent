"use client";

import { useMemo, useState } from "react";
import { AppointmentConfirmDocument, OrderConfirmDocument } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { newKey, useRunChange } from "@/ui/data/client";
import { Drawer } from "@/ui/drawer";
import { t } from "@/ui/messages";
import { suggestedMinutes, type Order } from "../order-actions";
import { failureText, SlotPicker, useMinutesLeft, type Hold } from "../slot-picker";

/**
 * Plans a visit of an order with the free times of its services. "Plan visit" confirms the order with the held visit,
 * or the visit of an order that is confirmed already.
 */
export function PlanVisitDrawer({ order, followUpOfId, onClose, onDone }: { order: Order; followUpOfId: string | null; onClose: () => void; onDone: () => void }) {
  const run = useRunChange();
  const [hold, setHold] = useState<Hold | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const minutesLeft = useMinutesLeft(hold?.holdExpiresAt ?? null);
  const itemIds = useMemo(() => [...new Set(order.lines.flatMap((line) => (line.catalogItem ? [line.catalogItem.id] : [])))], [order.lines]);
  // Each line counts once, whatever its quantity (MVP-B7).
  const suggested = suggestedMinutes(order.lines.map((line) => line.catalogItem?.durationMinutes));

  const plan = async () => {
    if (!hold) return;
    setPending(true);
    setProblem(null);
    const outcome =
      order.status === "REQUESTED"
        ? await run(OrderConfirmDocument, { id: order.id, version: order.version }, "orderConfirm", newKey())
        : await run(AppointmentConfirmDocument, { id: hold.id, version: hold.version }, "appointmentConfirm", newKey());
    setPending(false);
    if (outcome.kind === "ok") return onDone();
    if (outcome.kind === "refused" && outcome.errors[0]?.reason === "hold_expired") setHold(null);
    setProblem(failureText(outcome));
  };

  const title = followUpOfId ? t("orders.plan.returnTitle", { number: order.number }) : t("orders.plan.title", { number: order.number });
  return (
    <Drawer
      open
      onClose={onClose}
      title={title}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button tone="primary" pending={pending} disabledReason={!hold || minutesLeft === 0 ? t("orders.plan.chooseFirst") : undefined} onClick={() => void plan()}>
            {t("orders.plan.confirm")}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {problem && (
          <Callout tone="danger" live>
            {problem}
          </Callout>
        )}
        <SlotPicker
          zone={order.location.timeZone}
          itemIds={itemIds}
          suggestedMinutes={suggested}
          locationId={order.location.id}
          addressId={order.address?.id ?? null}
          orderId={order.id}
          followUpOfId={followUpOfId}
          hold={hold}
          onHold={setHold}
        />
      </div>
    </Drawer>
  );
}
