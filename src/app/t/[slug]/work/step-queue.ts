import type { OfflineStore } from "@/ui/data/offline-store";
import type { WaitingStep, WorkVisit } from "./work-model";

// The steps of a specialist wait on the phone and are sent in the order they were made, with the time each button was
// pressed (MVP-F8). Each has the idempotency key made at the press, so a step sent twice is done once.

/** What sending one step gave. */
export type SendResult =
  | { kind: "sent"; visit: WorkVisit | null }
  /** No connection, or the server could not answer: the step and all after it wait. */
  | { kind: "later" }
  /** The session ended: the steps wait until the same person signs in again. */
  | { kind: "signIn" }
  /** Refused: the later steps of this visit stop, with the reason. */
  | { kind: "refused"; text: string };

export type StepStore = OfflineStore<WaitingStep>;

export interface FlushResult {
  sent: WorkVisit[];
  /** True if steps still wait because there was no connection or no session. */
  waiting: boolean;
  signIn: boolean;
}

/**
 * Sends the waiting steps in their order. A refused step stops the later steps of its visit, which stay with the reason
 * until the person removes them; steps of other visits go on. Without a connection or a session it stops at once.
 */
export async function flushSteps(store: StepStore, send: (key: string, step: WaitingStep) => Promise<SendResult>): Promise<FlushResult> {
  const sent: WorkVisit[] = [];
  const stopped = new Set((await store.stopped()).map((entry) => entry.group));
  for (const change of await store.changes()) {
    if (stopped.has(change.group)) continue;
    const result = await send(change.key, change.payload);
    if (result.kind === "later" || result.kind === "signIn") return { sent, waiting: true, signIn: result.kind === "signIn" };
    if (result.kind === "refused") {
      await store.stop(change.group, result.text);
      stopped.add(change.group);
      continue;
    }
    await store.remove(change.key);
    if (result.visit) sent.push(result.visit);
  }
  return { sent, waiting: false, signIn: false };
}
