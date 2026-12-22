import { createJobGroups } from "./groups";
import type { DomainEvent, EventBus, StartOptions } from "./index";

// Time before a failed event is given again. Short, because the fake serves tests.
const FAKE_RETRY_MS = 1;

export interface FakeEventBus extends EventBus {
  /** Events published so far, oldest first. */
  readonly published: DomainEvent[];
}

/** Event bus in memory, for tests. It ignores the transaction. */
export function createFakeEventBus(): FakeEventBus {
  const published: DomainEvent[] = [];
  const waiting: { event: DomainEvent; notBefore: number }[] = [];
  const groups = createJobGroups();

  async function handle(item: { event: DomainEvent }, now: Date): Promise<boolean> {
    try {
      await groups.runHandlers(item.event);
      return true;
    } catch {
      waiting.push({ event: item.event, notBefore: now.getTime() + FAKE_RETRY_MS });
      return false;
    }
  }

  function start(now: Date, options: StartOptions = {}): Promise<boolean>[] {
    const { onFinished } = options;
    const started: Promise<boolean>[] = [];
    for (const group of options.groups ?? groups.groups) {
      const due = waiting
        .filter((item) => item.notBefore <= now.getTime() && groups.groupOf(item.event.type) === group && (!options.tenantId || item.event.tenantId === options.tenantId))
        .slice(0, groups.free(group));
      for (const item of due) {
        waiting.splice(waiting.indexOf(item), 1);
        started.push(groups.run(group, () => handle(item, now), onFinished));
      }
    }
    return started;
  }

  return {
    published,
    async publish(_tx, event) {
      published.push(event);
      waiting.push({ event, notBefore: 0 });
    },
    on: groups.on,
    async start(now, options = {}) {
      return start(now, options).length;
    },
    idle: groups.idle,
    async deliver(now, only = {}) {
      const results = await Promise.all(start(now, only));
      return results.filter(Boolean).length;
    },
  };
}
