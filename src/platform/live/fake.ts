import { AsyncResource } from "node:async_hooks";
import type { LiveMessage, LiveUpdates } from "./index";

/** Live updates in memory, for tests. */
export function createFakeLiveUpdates(): LiveUpdates {
  const listeners = new Map<string, Set<(message: LiveMessage) => void>>();
  const keyOf = (tenantId: string, topic: string) => `${tenantId}|${topic}`;
  return {
    async notify(tenantId, topic, message) {
      for (const onMessage of listeners.get(keyOf(tenantId, topic)) ?? []) onMessage(message);
    },
    async notifyOnCommit(_tx, tenantId, topic, message) {
      await this.notify(tenantId, topic, message);
    },
    async listen(tenantId, topic, onMessage) {
      const key = keyOf(tenantId, topic);
      const set = listeners.get(key) ?? new Set();
      // As in the adapter of PostgreSQL: each listener runs in the context of its own listen (#734).
      const bound = AsyncResource.bind(onMessage);
      set.add(bound);
      listeners.set(key, set);
      return async () => void set.delete(bound);
    },
    async close() {
      listeners.clear();
    },
  };
}
