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

/** The name of the listening connection in pg_stat_activity. */
const APPLICATION_NAME = "prorab-live";
/** Wait before listening again after the connection was lost, so a database that restarts is not asked every moment. */
export const RECONNECT_MS = 2_000;

/**
 * Live updates through PostgreSQL LISTEN and NOTIFY.
 * A lost listening connection, as after a failover or an idle timeout, is logged and opened again: messages sent in
 * between are lost, which pages already allow for (they load again on focus). It never stops the process.
 * Cost: one held connection per process for listening, and one short query for each message sent.
 */
export function createPostgresLiveUpdates(databaseUrl: string, options: { applicationName?: string } = {}): LiveUpdates {
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  // An idle connection of the pool that the database ends would otherwise throw in the process.
  pool.on("error", (error) => log.warn("A connection for live updates was lost", { error: error.message }));
  const listeners = new Map<string, Set<(message: LiveMessage) => void>>();
  let listener: Promise<Client> | undefined;
  let closed = false;

  const keyOf = (tenantId: string, topic: string) => `${tenantId}|${topic}`;

  const lost = (client: Client, error?: Error) => {
    if (closed || !listener) return;
    log.warn("The connection for live updates was lost; listening again", { error: error?.message ?? "ended" });
    listener = undefined;
    client.removeAllListeners();
    client.on("error", () => undefined);
    void client.end().catch(() => undefined);
    setTimeout(() => {
      if (!closed && listeners.size > 0) connect().catch((reason: unknown) => lost(client, reason instanceof Error ? reason : new Error(String(reason))));
    }, RECONNECT_MS).unref();
  };

  const connect = () => {
    listener ??= (async () => {
      const client = new Client({ connectionString: databaseUrl, application_name: options.applicationName ?? APPLICATION_NAME });
      client.on("error", (error) => lost(client, error));
      client.on("end", () => lost(client));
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
    // A failed connect may be tried again by the next listen.
    listener.catch(() => {
      listener = undefined;
    });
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
      closed = true;
      listeners.clear();
      if (listener) await (await listener).end();
      listener = undefined;
      await pool.end();
    },
  };
}
