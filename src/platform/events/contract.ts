import { describe, expect, it } from "vitest";
import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import type { DomainEvent, EventBus } from "./index";

export interface EventBusHarness {
  bus: EventBus;
  /** Runs the function in a transaction that commits. */
  committed(run: (tx: Transaction) => Promise<void>): Promise<void>;
}

const event = (type: string): DomainEvent => ({
  id: newId(),
  type,
  tenantId: newId(),
  occurredAt: new Date(),
  entity: { type: "quote", id: newId() },
  data: { from: "sent", to: "accepted" },
});

const later = (now: Date, ms: number) => new Date(now.getTime() + ms);

// Long enough for every adapter to give a failed event again.
const RETRY_WAIT_MS = 60 * 60 * 1000;

/** Tests that every EventBus adapter must pass. */
export function eventBusContract(name: string, harness: () => EventBusHarness) {
  describe(`EventBus contract: ${name}`, () => {
    it("gives a committed event to its handler", async () => {
      const { bus, committed } = harness();
      const type = `test.${newId()}`;
      const seen: DomainEvent[] = [];
      bus.on(type, async (e) => void seen.push(e));
      const sent = event(type);
      await committed((tx) => bus.publish(tx, sent));
      await bus.deliver(new Date());
      expect(seen.map((e) => e.id)).toEqual([sent.id]);
    });

    it("gives the event again after its handler failed", async () => {
      const { bus, committed } = harness();
      const type = `test.${newId()}`;
      let calls = 0;
      bus.on(type, async () => {
        calls += 1;
        if (calls === 1) throw new Error("handler failed once");
      });
      await committed((tx) => bus.publish(tx, event(type)));
      const now = new Date();
      await bus.deliver(now);
      await bus.deliver(later(now, RETRY_WAIT_MS));
      expect(calls).toBe(2);
    });

    it("gives an event only to the handlers of its type", async () => {
      const { bus, committed } = harness();
      const type = `test.${newId()}`;
      let other = 0;
      bus.on(`test.${newId()}`, async () => void (other += 1));
      await committed((tx) => bus.publish(tx, event(type)));
      await bus.deliver(new Date());
      expect(other).toBe(0);
    });
  });
}
