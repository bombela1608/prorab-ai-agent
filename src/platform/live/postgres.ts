import { Client, Pool } from "pg";
import { log } from "@/platform/log";
import type { LiveMessage, LiveUpdates } from "./index";

// One PostgreSQL channel for all companies. Names of channels are limited to 63 bytes, so company and topic go into the message.
export const LIVE_CHANNEL = "live_updates";
const CHANNEL = LIVE_CHANNEL;

interface Envelope {
  tenantId: string;
  topic: string;
  message: LiveMessage;
}

/** The text of a message on LIVE_CHANNEL. The event bus sends one inside a transaction, so it leaves only on commit. */
export function liveEnvelope(tenantId: string, topic: string, message: LiveMessage): string {
  const envelope: Envelope = { tenantId, topic, message };
  return JSON.stringify(envelope);
}

/**
 * Live updates through PostgreSQL LISTEN and NOTIFY.
 * Cost: one held connection per process for listening, and one short query for each message sent.
 */
export function createPostgresLiveUpdates(databaseUrl: string): LiveUpdates {
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  const listeners = new Map<string, Set<(message: LiveMessage) => void>>();
  let listener: Promise<Client> | undefined;

  const keyOf = (tenantId: string, topic: string) => `${tenantId}|${topic}`;

  const connect = () => {
    listener ??= (async () => {
      const client = new Client({ connectionString: databaseUrl });
      await client.connect();
      client.on("notification", (notification) => {
        if (notification.channel !== CHANNEL || !notification.payload) return;
        try {
          const envelope = JSON.parse(notification.payload) as Envelope;
          for (const onMessage of listeners.get(keyOf(envelope.tenantId, envelope.topic)) ?? []) onMessage(envelope.message);
        } catch (error) {
          log.warn("A live update could not be read", { error: String(error) });
        }
      });
      await client.query(`LISTEN ${CHANNEL}`);
      return client;
    })();
    return listener;
  };

  return {
    async notify(tenantId, topic, message) {
      await pool.query("select pg_notify($1, $2)", [CHANNEL, liveEnvelope(tenantId, topic, message)]);
    },

    async listen(tenantId, topic, onMessage) {
      await connect();
      const key = keyOf(tenantId, topic);
      const set = listeners.get(key) ?? new Set();
      set.add(onMessage);
      listeners.set(key, set);
      return async () => {
        set.delete(onMessage);
        if (set.size === 0) listeners.delete(key);
      };
    },

    async close() {
      listeners.clear();
      if (listener) await (await listener).end();
      listener = undefined;
      await pool.end();
    },
  };
}
