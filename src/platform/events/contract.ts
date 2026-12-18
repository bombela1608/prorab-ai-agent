import { describe, expect, it } from "vitest";
import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import { JobGroupError } from "./groups";
import { JOB_GROUP_LIMITS, type DomainEvent, type EventBus } from "./index";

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

// How long a test waits for a handler that must start.
const START_WAIT_MS = 5_000;

/** Resolves when the check is true. Rejects with the name of the condition after START_WAIT_MS. */
async function until(name: string, check: () => boolean) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > START_WAIT_MS) throw new Error(`Timed out: ${name}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** A promise that the test resolves, to end slow handlers. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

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

    it("runs a group up to its limit at the same time, and the next event when a place is free", async () => {
      const { bus, committed } = harness();
      const type = `test.${newId()}`;
      const slow = gate();
      let started = 0;
      let finished = 0;
      bus.on(
        type,
        async () => {
          started += 1;
          await slow.opened;
          finished += 1;
        },
        { group: "ai" },
      );
      const count = JOB_GROUP_LIMITS.ai + 1;
      await committed(async (tx) => {
        for (let i = 0; i < count; i += 1) await bus.publish(tx, event(type));
      });
      const now = new Date();
      await bus.start(now);
      await until("the first jobs run", () => started === JOB_GROUP_LIMITS.ai);
      await bus.start(now);
      expect(started).toBe(JOB_GROUP_LIMITS.ai);
      slow.open();
      await bus.idle();
      await bus.start(now);
      await bus.idle();
      expect(finished).toBe(count);
    });

    it("runs another group while one group is full of slow jobs", async () => {
      const { bus, committed } = harness();
      const document = `test.${newId()}`;
      const message = `test.${newId()}`;
      const slow = gate();
      let reading = 0;
      let sent = 0;
      bus.on(
        document,
        async () => {
          reading += 1;
          await slow.opened;
        },
        { group: "knowledge" },
      );
      bus.on(message, async () => void (sent += 1), { group: "send" });
      await committed(async (tx) => {
        await bus.publish(tx, event(document));
        await bus.publish(tx, event(document));
      });
      const now = new Date();
      await bus.start(now);
      await until("the document is read", () => reading === 1);
      await committed((tx) => bus.publish(tx, event(message)));
      await bus.start(now);
      await until("the message is sent", () => sent === 1);
      expect(reading).toBe(1);
      slow.open();
      await bus.idle();
      await bus.start(now);
      await bus.idle();
      expect(reading).toBe(2);
    });

    it("refuses two groups for one event type", () => {
      const { bus } = harness();
      const type = `test.${newId()}`;
      bus.on(type, async () => {}, { group: "send" });
      expect(() => bus.on(type, async () => {}, { group: "ai" })).toThrow(JobGroupError);
    });
  });
}
