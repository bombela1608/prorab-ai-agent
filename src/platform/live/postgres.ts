import { AsyncResource } from "node:async_hooks";
import { Client, Pool } from "pg";
import { log } from "@/platform/log";
import type { LiveMessage, LiveUpdates } from "./index";

// One PostgreSQL channel for all companies. Names of channels are limited to 63 bytes, so company and topic go into the message.
const CHANNEL = "live_updates";

interface Envelope {
  tenantId: string;
  topic: string;
  message: LiveMessage;
}

/** The text of a message on the channel: one channel for all, so company and topic travel in it. */
function liveEnvelope(tenantId: string, topic: string, message: LiveMessage): string {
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

  // The connection that listens now. A client that failed to listen, or was replaced, is not it.
  let current: Client | undefined;
  let retry: NodeJS.Timeout | undefined;

  const drop = (client: Client) => {
    client.removeAllListeners();
    client.on("error", () => undefined);
    void client.end().catch(() => undefined);
  };

  // Tries to listen again after RECONNECT_MS, and again after each failure, while anyone listens.
  const listenLater = () => {
    if (closed || retry) return;
    retry = setTimeout(() => {
      retry = undefined;
      if (!closed && listeners.size > 0) connect().catch(() => undefined);
    }, RECONNECT_MS);
    retry.unref();
  };

  const lost = (client: Client, error?: Error) => {
    if (closed || client !== current) return;
    log.warn("The connection for live updates was lost; listening again", { error: error?.message ?? "ended" });
    current = undefined;
    listener = undefined;
    drop(client);
    listenLater();
  };

  const deliver = (payload: string) => {
    let envelope: Envelope;
    try {
      envelope = JSON.parse(payload) as Envelope;
    } catch (error) {
      log.warn("A live update could not be read", { error: String(error) });
      return;
    }
    // One listener that throws does not keep the message from the others.
    for (const onMessage of listeners.get(keyOf(envelope.tenantId, envelope.topic)) ?? []) {
      try {
        onMessage(envelope.message);
      } catch (error) {
        log.warn("A listener of live updates failed", { topic: envelope.topic, error: String(error) });
      }
    }
  };

  const connect = () => {
    listener ??= (async () => {
      const client = new Client({ connectionString: databaseUrl, application_name: options.applicationName ?? APPLICATION_NAME });
      client.on("error", (error) => lost(client, error));
      client.on("end", () => lost(client));
      client.on("notification", (notification) => {
        if (notification.channel === CHANNEL && notification.payload) deliver(notification.payload);
      });
      try {
        await client.connect();
        await client.query(`LISTEN ${CHANNEL}`);
      } catch (error) {
        drop(client);
        throw error;
      }
      current = client;
      return client;
    })();
    // A failed connect is tried again later, and by the next listen.
    listener.catch((error: unknown) => {
      listener = undefined;
      if (closed) return;
      log.warn("Live updates could not listen; trying again", { error: String(error) });
      listenLater();
    });
    return listener;
  };

  return {
    async notify(tenantId, topic, message) {
      await pool.query("select pg_notify($1, $2)", [CHANNEL, liveEnvelope(tenantId, topic, message)]);
    },

    /** NOTIFY in the transaction: PostgreSQL sends it after the commit, and never after a rollback. */
    async notifyOnCommit(tx, tenantId, topic, message) {
      await tx.$executeRaw`select pg_notify(${CHANNEL}, ${liveEnvelope(tenantId, topic, message)})`;
    },

    async listen(tenantId, topic, onMessage) {
      await connect();
      const key = keyOf(tenantId, topic);
      const set = listeners.get(key) ?? new Set();
      // Each listener runs in the context of its own listen, so it reads with the rights of its own request, not of
      // the request that opened the connection or of the sender (#734).
      const bound = AsyncResource.bind(onMessage);
      set.add(bound);
      listeners.set(key, set);
      return async () => {
        set.delete(bound);
        if (set.size === 0) listeners.delete(key);
      };
    },

    async close() {
      closed = true;
      clearTimeout(retry);
      listeners.clear();
      const client = await listener?.catch(() => undefined);
      listener = undefined;
      current = undefined;
      await client?.end().catch(() => undefined);
      await pool.end();
    },
  };
}
