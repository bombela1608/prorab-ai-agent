// Changes that wait on the device until they can be sent, such as the steps of a visit reported without a connection
// (MVP-F8). They are kept in IndexedDB, in one database per membership, which is one login in one company, so only the
// same person sends them, also after signing in again. Signing out deletes them, and the pages kept for use without a
// connection. See docs/milestones/mvp/frontend.md#mvp-f8-specialist-page.

/** One change that waits. `group` is the record it belongs to: when one change of a group is refused, the group stops. */
export interface WaitingChange<Payload> {
  /** The idempotency key, made when the person pressed the button. Sending again with it is harmless. */
  key: string;
  group: string;
  /** The order in which the changes were made; they are sent in this order. */
  seq: number;
  payload: Payload;
}

/** A group whose changes stopped, with the text of the reason. */
export interface StoppedGroup {
  group: string;
  text: string;
}

export interface OfflineStore<Payload> {
  changes(): Promise<WaitingChange<Payload>[]>;
  add(change: Omit<WaitingChange<Payload>, "seq">): Promise<WaitingChange<Payload>>;
  remove(key: string): Promise<void>;
  stopped(): Promise<StoppedGroup[]>;
  stop(group: string, text: string): Promise<void>;
  /** Forgets a stopped group and the changes that wait in it. */
  discard(group: string): Promise<void>;
}

/** The pages that the service worker keeps for use without a connection. public/work-sw.js uses the same name. */
export const PAGE_CACHE = "prorab-work-pages";

const VERSION = 1;
const CHANGES = "changes";
const STOPPED = "stopped";
const databaseName = (memberId: string) => `prorab-offline-${memberId}`;

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function open(memberId: string): Promise<IDBDatabase> {
  const request = indexedDB.open(databaseName(memberId), VERSION);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(CHANGES, { keyPath: "key" });
    request.result.createObjectStore(STOPPED, { keyPath: "group" });
  };
  const database = await done(request);
  // Signing out deletes the database; an open connection would hold that up.
  database.onversionchange = () => database.close();
  return database;
}

/** The waiting changes of one membership in IndexedDB of this browser. */
export function offlineStore<Payload>(memberId: string): OfflineStore<Payload> {
  let database: Promise<IDBDatabase> | null = null;
  const run = async <T>(name: string, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>) => {
    database ??= open(memberId);
    return done(work((await database).transaction(name, mode).objectStore(name)));
  };
  const changes = async () => ((await run(CHANGES, "readonly", (store) => store.getAll())) as WaitingChange<Payload>[]).sort((a, b) => a.seq - b.seq);
  return {
    changes,
    async add(change) {
      // The last seq is read and the change written in one transaction: two quick adds then never get the same seq (#172).
      database ??= open(memberId);
      const transaction = (await database).transaction(CHANGES, "readwrite");
      const store = transaction.objectStore(CHANGES);
      const all = (await done(store.getAll())) as WaitingChange<Payload>[];
      const saved = { ...change, seq: Math.max(0, ...all.map((entry) => entry.seq)) + 1 };
      await done(store.put(saved));
      return saved;
    },
    async remove(key) {
      await run(CHANGES, "readwrite", (store) => store.delete(key));
    },
    async stopped() {
      return (await run(STOPPED, "readonly", (store) => store.getAll())) as StoppedGroup[];
    },
    async stop(group, text) {
      await run(STOPPED, "readwrite", (store) => store.put({ group, text }));
    },
    async discard(group) {
      for (const change of (await changes()).filter((entry) => entry.group === group)) await run(CHANGES, "readwrite", (store) => store.delete(change.key));
      await run(STOPPED, "readwrite", (store) => store.delete(group));
    },
  };
}

/** The same in memory, for tests. */
export function memoryStore<Payload>(): OfflineStore<Payload> {
  const waiting = new Map<string, WaitingChange<Payload>>();
  const stops = new Map<string, string>();
  let seq = 0;
  return {
    async changes() {
      return [...waiting.values()].sort((a, b) => a.seq - b.seq);
    },
    async add(change) {
      seq += 1;
      const saved = { ...change, seq };
      waiting.set(saved.key, saved);
      return saved;
    },
    async remove(key) {
      waiting.delete(key);
    },
    async stopped() {
      return [...stops.entries()].map(([group, text]) => ({ group, text }));
    },
    async stop(group, text) {
      stops.set(group, text);
    },
    async discard(group) {
      for (const [key, change] of waiting) if (change.group === group) waiting.delete(key);
      stops.delete(group);
    },
  };
}

/** How many changes of this membership wait on this browser. Zero where IndexedDB is missing. */
export async function waitingCount(memberId: string): Promise<number> {
  if (typeof indexedDB === "undefined") return 0;
  return (await offlineStore(memberId).changes()).length;
}

/** Deletes what this browser keeps for use without a connection: the waiting changes and the kept pages. */
export async function clearOffline(memberId: string): Promise<void> {
  if (typeof indexedDB !== "undefined") await done(indexedDB.deleteDatabase(databaseName(memberId))).catch(() => undefined);
  if (typeof caches !== "undefined") await caches.delete(PAGE_CACHE);
}
