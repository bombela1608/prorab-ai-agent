import { describe, expect, it } from "vitest";
import { APPOINTMENT } from "@/platform/transitions/definitions";
import { memoryStore } from "@/ui/data/offline-store";
import { flushSteps, type SendResult } from "./step-queue";
import { STATUS_AFTER, STEPS_IN, withWaiting, type WaitingStep, type WorkVisit } from "./work-model";

const step = (visitId: string, name: WaitingStep["step"], minute: number): WaitingStep => ({
  visitId,
  step: name,
  occurredAt: `2026-12-17T16:${String(minute).padStart(2, "0")}:00Z`,
  text: null,
});

async function storeWith(...steps: WaitingStep[]) {
  const store = memoryStore<WaitingStep>();
  for (const [index, entry] of steps.entries()) await store.add({ key: `key-${index}`, group: entry.visitId, payload: entry });
  return store;
}

describe("waiting steps", () => {
  // MVP-F8, done when 2: steps made without a connection arrive once, in order, with their times.
  it("are sent once, in the order they were made, with the time of the press", async () => {
    const store = await storeWith(step("a", "departed", 1), step("a", "arrived", 20), step("a", "started", 25));
    const calls: [string, string, string][] = [];
    let online = false;
    const send = async (key: string, entry: WaitingStep): Promise<SendResult> => {
      if (!online) return { kind: "later" };
      calls.push([key, entry.step, entry.occurredAt]);
      return { kind: "sent", visit: null };
    };
    expect(await flushSteps(store, send)).toEqual({ sent: [], waiting: true, signIn: false });
    expect(await store.changes()).toHaveLength(3);
    online = true;
    await flushSteps(store, send);
    await flushSteps(store, send);
    expect(calls).toEqual([
      ["key-0", "departed", "2026-12-17T16:01:00Z"],
      ["key-1", "arrived", "2026-12-17T16:20:00Z"],
      ["key-2", "started", "2026-12-17T16:25:00Z"],
    ]);
    expect(await store.changes()).toEqual([]);
  });

  // MVP-F8, done when 3, and "a refused step stops the later steps of this visit".
  it("of a visit stop after a refusal, with the reason, and other visits go on", async () => {
    const store = await storeWith(step("gone", "departed", 1), step("other", "started", 2), step("gone", "arrived", 3));
    const sent: string[] = [];
    await flushSteps(store, async (_key, entry) => {
      if (entry.visitId === "gone") return { kind: "refused", text: "This visit is no longer yours" };
      sent.push(entry.visitId);
      return { kind: "sent", visit: null };
    });
    expect(sent).toEqual(["other"]);
    expect(await store.stopped()).toEqual([{ group: "gone", text: "This visit is no longer yours" }]);
    expect((await store.changes()).map((change) => change.payload.step)).toEqual(["departed", "arrived"]);
    await store.discard("gone");
    expect(await store.changes()).toEqual([]);
    expect(await store.stopped()).toEqual([]);
  });

  it("wait while the session has ended", async () => {
    const store = await storeWith(step("a", "departed", 1));
    expect(await flushSteps(store, async () => ({ kind: "signIn" }))).toEqual({ sent: [], waiting: true, signIn: true });
    expect(await store.changes()).toHaveLength(1);
  });
});

describe("the visit with its waiting steps", () => {
  const visit = { id: "a", status: "SCHEDULED", kind: "ON_SITE", allowedEvents: ["departed", "started", "customer_absent", "cancelled"] } as WorkVisit;

  it("shows the status after the steps and offers the next ones", () => {
    const shown = withWaiting(visit, [step("a", "departed", 1), step("a", "arrived", 2)]);
    expect(shown.status).toBe("ARRIVED");
    expect(shown.allowedEvents).toEqual(["started", "customer_absent"]);
    expect(withWaiting(visit, [step("b", "departed", 1)])).toBe(visit);
  });

  it("follows the appointment workflow", () => {
    const fromWorkflow = (status: string) =>
      APPOINTMENT.rows.filter((row) => row.from === status.toLowerCase() && row.event in STATUS_AFTER).map((row) => [row.event, row.to.toUpperCase()]);
    for (const [status, steps] of Object.entries(STEPS_IN)) {
      expect(fromWorkflow(status)).toEqual(steps.map((name) => [name, STATUS_AFTER[name]]));
    }
  });
});
