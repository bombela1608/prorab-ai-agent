"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { useQuery } from "urql";
import { AppointmentConfirmDocument, AppointmentHoldDocument, OrderConfirmDocument, SlotsDocument } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { goToSignIn, newKey, useRunChange } from "@/ui/data/client";
import { describeFailure, type Outcome } from "@/ui/data/outcome";
import { Drawer } from "@/ui/drawer";
import { formatDuration, formatMoment } from "@/ui/format";
import { t } from "@/ui/messages";
import type { Order } from "../order-actions";

/** How many free times show at first; "More times" shows the rest of the answer. */
const FIRST_SLOTS = 8;
/** How far ahead free times are looked for at first, in days. */
const SEARCH_DAYS = 7;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const SECOND_MS = 1000;
/** Durations a person can choose, in minutes. */
const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240, 360, 480];

interface Hold {
  id: string;
  version: number;
  startsAt: string;
  endsAt: string;
  holdExpiresAt: string | null;
  assignees: { id: string; fullName: string }[];
}

/** The minutes until a hold ends, counted down every second. */
function useMinutesLeft(until: string | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    // The count starts again with each hold, not when the drawer opened.
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, SECOND_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [until]);
  return until ? Math.max(0, Math.ceil((Date.parse(until) - now) / MINUTE_MS)) : null;
}

/** The text of a failed change, for the line under the free times. */
function failureText(outcome: Exclude<Outcome<unknown>, { kind: "ok" }>): string {
  const failure = describeFailure(outcome);
  if (failure.kind === "signIn") {
    goToSignIn();
    return "";
  }
  return failure.kind === "message" ? failure.text : t("errors.conflictTitle");
}

/**
 * Plans a visit of an order: the duration comes from the services and can be changed, the free times follow it, for
 * anyone or one employee. Choosing a time holds it; another choice moves the hold. "Plan visit" confirms the order with
 * it, or the visit of an order that is confirmed already. Leaving does not free the time: it is free after 10 minutes.
 */
export function PlanVisitDrawer({ order, followUpOfId, onClose, onDone }: { order: Order; followUpOfId: string | null; onClose: () => void; onDone: () => void }) {
  const run = useRunChange();
  const zone = order.location.timeZone;
  const durationId = useId();
  const employeeId = useId();
  const itemIds = useMemo(() => [...new Set(order.lines.flatMap((line) => (line.catalogItem ? [line.catalogItem.id] : [])))], [order.lines]);
  // Each line counts once, whatever its quantity (MVP-B7).
  const suggested = order.lines.reduce((sum, line) => sum + (line.catalogItem?.durationMinutes ?? 0), 0) || DURATIONS[3];
  const [duration, setDuration] = useState(suggested);
  const [employee, setEmployee] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [hold, setHold] = useState<Hold | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [period] = useState(() => ({ from: new Date().toISOString(), to: new Date(Date.now() + SEARCH_DAYS * DAY_MS).toISOString() }));
  const search = useMemo(
    () => ({ catalogItemIds: itemIds, locationId: order.location.id, addressId: order.address?.id ?? null, employeeId: employee || null, appointmentId: hold?.id ?? null, period, durationMinutes: duration }),
    [itemIds, order.location.id, order.address?.id, employee, hold?.id, period, duration],
  );
  const [{ data, fetching, error }, refetch] = useQuery({ query: SlotsDocument, variables: { search } });
  const minutesLeft = useMinutesLeft(hold?.holdExpiresAt ?? null);
  const expired = hold !== null && minutesLeft === 0;
  const slots = useMemo(() => data?.slots ?? [], [data]);
  const people = useMemo(() => {
    const seen = new Map<string, string>();
    for (const slot of slots) for (const person of slot.employees) seen.set(person.id, person.fullName);
    return [...seen].map(([id, fullName]) => ({ id, fullName }));
  }, [slots]);

  const choose = async (slot: (typeof slots)[number]) => {
    setPending(slot.startsAt);
    setProblem(null);
    const who = employee || slot.employees[0].id;
    const outcome = await run(
      AppointmentHoldDocument,
      {
        id: expired ? null : (hold?.id ?? null),
        version: expired ? null : (hold?.version ?? null),
        input: {
          orderId: order.id,
          kind: order.address ? "ON_SITE" : "ON_PREMISES",
          startsAt: slot.startsAt,
          endsAt: slot.endsAt,
          addressId: order.address?.id ?? null,
          locationId: order.location.id,
          employeeIds: [who],
          followUpOfId,
        },
      },
      "appointmentHold",
      newKey(),
    );
    setPending(null);
    if (outcome.kind === "ok") return setHold(outcome.value as Hold);
    const reason = outcome.kind === "refused" ? outcome.errors[0]?.reason : null;
    if (reason === "hold_expired") setHold(null);
    // A time taken meanwhile: the list is loaded again, with the nearest free times.
    setProblem(reason === "time_taken" ? t("orders.plan.taken") : failureText(outcome));
    refetch({ requestPolicy: "network-only" });
  };

  const plan = async () => {
    if (!hold) return;
    setPending("plan");
    setProblem(null);
    const outcome =
      order.status === "REQUESTED"
        ? await run(OrderConfirmDocument, { id: order.id, version: order.version }, "orderConfirm", newKey())
        : await run(AppointmentConfirmDocument, { id: hold.id, version: hold.version }, "appointmentConfirm", newKey());
    setPending(null);
    if (outcome.kind === "ok") return onDone();
    if (outcome.kind === "refused" && outcome.errors[0]?.reason === "hold_expired") setHold(null);
    setProblem(failureText(outcome));
  };

  const assignee = hold?.assignees.map((person) => person.fullName).join(", ") ?? "";
  const title = followUpOfId ? t("orders.plan.returnTitle", { number: order.number }) : t("orders.plan.title", { number: order.number });
  return (
    <Drawer
      open
      onClose={onClose}
      title={title}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button tone="primary" pending={pending === "plan"} disabledReason={!hold || expired ? t("orders.plan.chooseFirst") : undefined} onClick={() => void plan()}>
            {t("orders.plan.confirm")}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label htmlFor={durationId} className="font-medium">
              {t("orders.plan.duration")}
            </label>
            <select id={durationId} value={duration} onChange={(event) => setDuration(Number(event.target.value))} className="min-h-control rounded-control border border-border-input bg-surface px-3">
              {[...new Set([suggested, ...DURATIONS])]
                .sort((a, b) => a - b)
                .map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {formatDuration(minutes)}
                  </option>
                ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={employeeId} className="font-medium">
              {t("orders.plan.employee")}
            </label>
            <select id={employeeId} value={employee} onChange={(event) => setEmployee(event.target.value)} className="min-h-control rounded-control border border-border-input bg-surface px-3">
              <option value="">{t("orders.plan.anyone")}</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.fullName}
                </option>
              ))}
            </select>
          </div>
        </div>
        {hold && !expired && (
          <Callout tone="info">{t("orders.plan.held", { time: formatMoment(hold.startsAt, zone), name: assignee, minutes: minutesLeft ?? 0 })}</Callout>
        )}
        {expired && <Callout tone="warning">{t("orders.plan.expired")}</Callout>}
        {problem && (
          <Callout tone="danger" live>
            {problem}
          </Callout>
        )}
        <fieldset>
          <legend className="mb-2 font-semibold">{t("orders.plan.times")}</legend>
          {error ? (
            <p className="text-text-muted">{t("errors.internal")}</p>
          ) : fetching && !data ? (
            <p className="text-text-muted">{t("common.loading")}</p>
          ) : slots.length === 0 ? (
            <p className="text-text-muted">{t("orders.plan.none")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {(showAll ? slots : slots.slice(0, FIRST_SLOTS)).map((slot) => {
                const chosen = hold !== null && !expired && hold.startsAt === slot.startsAt;
                return (
                  <li key={slot.startsAt}>
                    <Button
                      className="w-full justify-between"
                      tone={chosen ? "primary" : "secondary"}
                      aria-pressed={chosen}
                      pending={pending === slot.startsAt}
                      onClick={() => void choose(slot)}
                    >
                      <span>
                        {formatMoment(slot.startsAt, zone)}–{formatMoment(slot.endsAt, zone).split(", ").at(-1)}
                      </span>
                      <span className="text-sm font-normal">{slot.employees.map((person) => person.fullName).join(", ")}</span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {!showAll && slots.length > FIRST_SLOTS && (
            <Button tone="quiet" className="mt-2" onClick={() => setShowAll(true)}>
              {t("orders.plan.more")}
            </Button>
          )}
        </fieldset>
      </div>
    </Drawer>
  );
}
