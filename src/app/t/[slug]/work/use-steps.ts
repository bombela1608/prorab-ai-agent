"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { WorkArriveDocument, WorkCustomerAbsentDocument, WorkDepartDocument, WorkFinishDocument, WorkReturnNeededDocument, WorkStartDocument } from "@/generated/graphql/staff";
import { newKey, useRunChange } from "@/ui/data/client";
import { offlineStore, type StoppedGroup } from "@/ui/data/offline-store";
import { describeFailure, type Outcome } from "@/ui/data/outcome";
import { t } from "@/ui/messages";
import { flushSteps, type SendResult } from "./step-queue";
import type { WaitingStep, WorkVisit } from "./work-model";

function subscribeOnline(change: () => void) {
  window.addEventListener("online", change);
  window.addEventListener("offline", change);
  return () => {
    window.removeEventListener("online", change);
    window.removeEventListener("offline", change);
  };
}

/** While steps wait, the page tries to send them this often, besides when the connection comes back. */
const RETRY_MS = 30_000;

/**
 * Top-level errors after which the same step may still pass: a fault of the server, or a limit. Every other top-level
 * error (FORBIDDEN, VALIDATION, NOT_FOUND, NOT_IMPLEMENTED) stays the same on each try, so the step is refused, as
 * MVP-F8 says, instead of holding the steps behind it for ever.
 */
const PASSING_ERRORS = new Set(["INTERNAL", "RATE_LIMITED"]);

function resultOf(outcome: Outcome<unknown>): SendResult {
  if (outcome.kind === "ok") return { kind: "sent", visit: outcome.value as WorkVisit | null };
  if (outcome.kind === "offline") return { kind: "later" };
  if (outcome.kind === "failed") {
    if (outcome.code === "UNAUTHENTICATED") return { kind: "signIn" };
    if (PASSING_ERRORS.has(outcome.code)) return { kind: "later" };
    if (outcome.code === "NOT_FOUND") return { kind: "refused", text: t("work.gone") };
    const failure = describeFailure(outcome);
    return { kind: "refused", text: failure.kind === "message" ? failure.text : t("errors.unknown") };
  }
  // A visit given to someone else is unknown to the specialist.
  if (outcome.errors.some((error) => error.code === "NOT_FOUND")) return { kind: "refused", text: t("work.gone") };
  const failure = describeFailure(outcome);
  return {
    kind: "refused",
    text: failure.kind === "message" ? failure.text : failure.kind === "fields" ? failure.errors.map((error) => error.text).join(" ") : t("errors.unknown"),
  };
}

/**
 * The steps of this person that wait on this phone, and how to add one (MVP-F8). Every step goes through here: it is
 * kept first, then sent, so it is never lost when the connection drops. Steps are sent without a version, because
 * the status decides.
 */
export function useSteps(memberId: string) {
  const run = useRunChange();
  const router = useRouter();
  const store = useMemo(() => offlineStore<WaitingStep>(memberId), [memberId]);
  const [waiting, setWaiting] = useState<WaitingStep[]>([]);
  const [stopped, setStopped] = useState<StoppedGroup[]>([]);
  // Visits as the server answered the sent steps: they show until the page has loaded them again.
  const [sent, setSent] = useState<ReadonlyMap<string, WorkVisit>>(new Map());
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
  const [signIn, setSignIn] = useState(false);
  const busy = useRef(false);
  // A step added while a send runs is sent right after it, not at the next retry.
  const again = useRef(false);
  // A second tap while a step is still being kept would keep the same step twice; the server refuses the second one,
  // and that stops every later step of the visit.
  const adding = useRef(false);

  const reload = useCallback(
    () =>
      Promise.all([store.changes(), store.stopped()]).then(([changes, stops]) => {
        setWaiting(changes.map((change) => change.payload));
        setStopped(stops);
      }),
    [store],
  );

  const send = useCallback(
    async (key: string, step: WaitingStep): Promise<SendResult> => {
      const base = { id: step.visitId, occurredAt: step.occurredAt };
      const text = step.text ?? "";
      switch (step.step) {
        case "departed":
          return resultOf(await run(WorkDepartDocument, base, "appointmentDepart", key));
        case "arrived":
          return resultOf(await run(WorkArriveDocument, base, "appointmentArrive", key));
        case "started":
          return resultOf(await run(WorkStartDocument, base, "appointmentStart", key));
        case "finished":
          return resultOf(await run(WorkFinishDocument, { ...base, note: step.text }, "appointmentFinish", key));
        case "return_needed":
          return resultOf(await run(WorkReturnNeededDocument, { ...base, reason: text }, "appointmentReturnNeeded", key));
        case "customer_absent":
          return resultOf(await run(WorkCustomerAbsentDocument, { ...base, reason: text }, "appointmentCustomerAbsent", key));
      }
    },
    [run],
  );

  const flush = useCallback(async () => {
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    try {
      do {
        again.current = false;
        const result = await flushSteps(store, send);
        setSignIn(result.signIn);
        await reload();
        // The server's view of the sent visits; only with a connection, which a sent step proves.
        if (result.sent.length > 0) {
          setSent((current) => new Map([...current, ...result.sent.map((visit) => [visit.id, visit] as const)]));
          router.refresh();
        }
      } while (again.current);
    } finally {
      busy.current = false;
    }
  }, [store, send, reload, router]);

  // What waits is sent when the page opens and whenever the connection comes back.
  useEffect(() => {
    const sendNow = () => void flush();
    if (navigator.onLine) sendNow();
    else void reload();
    window.addEventListener("online", sendNow);
    return () => window.removeEventListener("online", sendNow);
  }, [flush, reload]);

  useEffect(() => {
    if (waiting.length === 0) return;
    const timer = window.setInterval(() => navigator.onLine && void flush(), RETRY_MS);
    return () => window.clearInterval(timer);
  }, [waiting.length, flush]);

  /** Keeps a step with the time of the press and a new idempotency key, then tries to send it. */
  const add = useCallback(
    async (step: WaitingStep) => {
      if (adding.current) return;
      adding.current = true;
      try {
        await store.add({ key: newKey(), group: step.visitId, payload: step });
        await reload();
      } finally {
        adding.current = false;
      }
      void flush();
    },
    [store, reload, flush],
  );

  /** Forgets the stopped steps of a visit. */
  const discard = useCallback(
    async (visitId: string) => {
      await store.discard(visitId);
      await reload();
    },
    [store, reload],
  );

  // Steps of a stopped visit are never sent until the person removes them, so they do not move the visit on (#154).
  const sending = useMemo(() => waiting.filter((step) => !stopped.some((stop) => stop.group === step.visitId)), [waiting, stopped]);
  const isStopped = useCallback((visitId: string) => stopped.some((stop) => stop.group === visitId), [stopped]);

  /** The newer of a loaded visit and the answer to its last sent step. */
  const latest = useCallback((visit: WorkVisit): WorkVisit => {
    const answer = sent.get(visit.id);
    return answer && Date.parse(answer.updatedAt) > Date.parse(visit.updatedAt) ? answer : visit;
  }, [sent]);

  return { waiting, sending, stopped, isStopped, online, signIn, add, discard, latest };
}

export type Steps = ReturnType<typeof useSteps>;
