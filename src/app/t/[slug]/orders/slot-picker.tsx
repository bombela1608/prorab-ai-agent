"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { useQuery } from "urql";
import { AppointmentHoldDocument, SlotsDocument } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { goToSignIn, newKey, useRunChange } from "@/ui/data/client";
import { describeFailure, type Outcome } from "@/ui/data/outcome";
import { formatDuration, formatMoment } from "@/ui/format";
import { t } from "@/ui/messages";
import { DAY_MS, MINUTE_MS, SECOND_MS } from "@/platform/time/units";

/** How many free times show at first; "More times" shows the rest of the answer. */
const FIRST_SLOTS = 8;
/** How far ahead free times are looked for, in days. */
const SEARCH_DAYS = 7;
/** Durations a person can choose, in minutes, besides the one the services suggest. */
const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240, 360, 480];
/** The duration when the services name none. */
const FALLBACK_MINUTES = 60;

export interface Hold {
  id: string;
  version: number;
  startsAt: string;
  endsAt: string;
  holdExpiresAt: string | null;
  assignees: { id: string; fullName: string }[];
}

/** The minutes until a hold ends, counted down every second from when the hold was made. */
export function useMinutesLeft(until: string | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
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

/**
 * What tells one free time from another in the list: its start, end and people. The API may offer one start more than
 * once, for other people, so the start alone is not enough.
 */
export function slotKey(slot: { startsAt: string; endsAt: string; employees: { id: string }[]; team: { id: string }[] }): string {
  return [slot.startsAt, slot.endsAt, ...slot.employees.map((person) => person.id).sort(), ...slot.team.map((person) => `team:${person.id}`).sort()].join("|");
}

/**
 * Who comes for a free time: the names of those who can do it alone, or the team that must come together (PILOT-B6),
 * with the travel from the visit before when the API knows it.
 */
export function slotPeople(slot: { employees: { fullName: string }[]; team: { fullName: string }[]; travelMinutes?: number | null }): string {
  const people = slot.team.length > 0 ? t("orders.plan.team", { names: slot.team.map((person) => person.fullName).join(" + ") }) : slot.employees.map((person) => person.fullName).join(", ");
  return slot.travelMinutes ? `${people} · ${t("orders.plan.travel", { minutes: slot.travelMinutes })}` : people;
}

/** The employees a chosen free time is held for: the chosen person, the whole team, or the first who can do it. */
export function slotEmployees(slot: { employees: { id: string }[]; team: { id: string }[] }, chosen: string): string[] {
  if (slot.team.length > 0) return slot.team.map((person) => person.id);
  return [chosen || slot.employees[0].id];
}

/** The text of a failed change. */
export function failureText(outcome: Exclude<Outcome<unknown>, { kind: "ok" }>): string {
  const failure = describeFailure(outcome);
  if (failure.kind === "signIn") {
    goToSignIn();
    return "";
  }
  return failure.kind === "message" ? failure.text : t("errors.conflictTitle");
}

/**
 * Free times for services, and holding one. The duration is suggested from the services and can be changed; the times
 * follow it, for anyone or one employee. Choosing a time holds it for 10 minutes and shows the minutes left; another
 * choice moves the hold. The times are loaded with the hold's id, so its own time stays in the list. If the time was
 * taken meanwhile, the nearest free times are loaded again. Leaving does not free the time.
 */
export function SlotPicker({
  zone,
  itemIds,
  suggestedMinutes,
  locationId,
  addressId,
  orderId,
  followUpOfId = null,
  hold,
  onHold,
  start = null,
}: {
  zone: string;
  itemIds: string[];
  suggestedMinutes: number;
  locationId: string;
  addressId: string | null;
  /** The order of the visit, or null for a time held before the order exists. */
  orderId: string | null;
  followUpOfId?: string | null;
  hold: Hold | null;
  onHold: (hold: Hold | null) => void;
  /** Free times from this moment, for this employee, as clicked in the calendar. */
  start?: { at: string; employeeId: string | null } | null;
}) {
  const run = useRunChange();
  const durationId = useId();
  const employeeId = useId();
  const suggested = suggestedMinutes > 0 ? suggestedMinutes : FALLBACK_MINUTES;
  const [chosenDuration, setDuration] = useState<number | null>(null);
  const duration = chosenDuration ?? suggested;
  const [employee, setEmployee] = useState(start?.employeeId ?? "");
  const [showAll, setShowAll] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [period] = useState(() => {
    const from = Math.max(Date.now(), start ? Date.parse(start.at) : 0);
    return { from: new Date(from).toISOString(), to: new Date(from + SEARCH_DAYS * DAY_MS).toISOString() };
  });
  const minutesLeft = useMinutesLeft(hold?.holdExpiresAt ?? null);
  const expired = hold !== null && minutesLeft === 0;
  const search = useMemo(
    () => ({ catalogItemIds: itemIds, locationId, addressId, employeeId: employee || null, appointmentId: expired ? null : (hold?.id ?? null), period, durationMinutes: duration }),
    [itemIds, locationId, addressId, employee, expired, hold?.id, period, duration],
  );
  const [{ data, fetching, error }, refetch] = useQuery({ query: SlotsDocument, variables: { search }, pause: itemIds.length === 0 });
  const slots = useMemo(() => data?.slots ?? [], [data]);
  const people = useMemo(() => {
    const seen = new Map<string, string>();
    for (const slot of slots) for (const person of slot.employees) seen.set(person.id, person.fullName);
    return [...seen].map(([id, fullName]) => ({ id, fullName }));
  }, [slots]);

  const choose = async (slot: (typeof slots)[number]) => {
    setPending(slotKey(slot));
    setProblem(null);
    const outcome = await run(
      AppointmentHoldDocument,
      {
        id: expired ? null : (hold?.id ?? null),
        version: expired ? null : (hold?.version ?? null),
        input: { orderId, kind: addressId ? "ON_SITE" : "ON_PREMISES", startsAt: slot.startsAt, endsAt: slot.endsAt, addressId, locationId, employeeIds: slotEmployees(slot, employee), followUpOfId },
      },
      "appointmentHold",
      newKey(),
    );
    setPending(null);
    if (outcome.kind === "ok") return onHold(outcome.value as Hold);
    const reason = outcome.kind === "refused" ? outcome.errors[0]?.reason : null;
    if (reason === "hold_expired") onHold(null);
    setProblem(reason === "time_taken" ? t("orders.plan.taken") : failureText(outcome));
    refetch({ requestPolicy: "network-only" });
  };

  const assignee = hold?.assignees.map((person) => person.fullName).join(", ") ?? "";
  return (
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
      {hold && !expired && <Callout tone="info">{t("orders.plan.held", { time: formatMoment(hold.startsAt, zone), name: assignee, minutes: minutesLeft ?? 0 })}</Callout>}
      {expired && <Callout tone="warning">{t("orders.plan.expired")}</Callout>}
      {problem && (
        <Callout tone="danger" live>
          {problem}
        </Callout>
      )}
      {/* A fieldset is as wide as its content unless told otherwise. */}
      <fieldset className="min-w-0">
        <legend className="mb-2 font-semibold">{t("orders.plan.times")}</legend>
        {itemIds.length === 0 ? (
          <p className="text-text-muted">{t("orders.plan.servicesFirst")}</p>
        ) : error ? (
          <p className="text-text-muted">{t("errors.internal")}</p>
        ) : fetching && !data ? (
          <p className="text-text-muted">{t("common.loading")}</p>
        ) : slots.length === 0 ? (
          <p className="text-text-muted">{t("orders.plan.none")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {(showAll ? slots : slots.slice(0, FIRST_SLOTS)).map((slot) => {
              const key = slotKey(slot);
              const chosen = hold !== null && !expired && hold.startsAt === slot.startsAt && hold.endsAt === slot.endsAt;
              return (
                <li key={key}>
                  <Button className="w-full justify-between" tone={chosen ? "primary" : "secondary"} aria-pressed={chosen} pending={pending === key} onClick={() => void choose(slot)}>
                    <span className="shrink-0">
                      {formatMoment(slot.startsAt, zone)}–{formatMoment(slot.endsAt, zone).split(", ").at(-1)}
                    </span>
                    {/* The names wrap on a phone rather than widen the page. */}
                    <span className="min-w-0 text-right text-sm font-normal whitespace-normal">{slotPeople(slot)}</span>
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
  );
}
