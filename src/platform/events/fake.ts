import type { DomainEvent, EventBus, EventHandler } from "./index";

// Time before a failed event is given again. Short, because the fake serves tests.
const FAKE_RETRY_MS = 1;

export interface FakeEventBus extends EventBus {
  /** Events published so far, oldest first. */
  readonly published: DomainEvent[];
}

/** Event bus in memory, for tests. It ignores the transaction. */
export function createFakeEventBus(): FakeEventBus {
  const published: DomainEvent[] = [];
  const waiting: { event: DomainEvent; handler: EventHandler; notBefore: number }[] = [];
  const handlers = new Map<string, EventHandler[]>();

  return {
    published,
    async publish(_tx, event) {
      published.push(event);
      for (const handler of handlers.get(event.type) ?? []) waiting.push({ event, handler, notBefore: 0 });
    },
    on(type, handler) {
      handlers.set(type, [...(handlers.get(type) ?? []), handler]);
    },
    async deliver(now) {
      let delivered = 0;
      const due = waiting.filter((item) => item.notBefore <= now.getTime());
      for (const item of due) {
        waiting.splice(waiting.indexOf(item), 1);
        try {
          await item.handler(item.event);
          delivered += 1;
        } catch {
          waiting.push({ ...item, notBefore: now.getTime() + FAKE_RETRY_MS });
        }
      }
      return delivered;
    },
  };
}
