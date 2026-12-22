import type { RequestContext } from "@/platform/context";

/** What every resolver gets. */
export interface GraphQLContext {
  requestId: string;
  request: Request;
  /** The signed-in person, or null. */
  session: RequestContext | null;
  /** The company of the address, or null if it is unknown. Undefined for addresses without a company. */
  companyId?: string | null;
  /** The Idempotency-Key header, needed by every mutation. */
  idempotencyKey: string | null;
  /**
   * Reads shared by the operations of one page load, which the layout and the page run one by one (see runOperation in
   * src/platform/pages). Absent for requests to the GraphQL endpoints.
   */
  pageReads?: Map<string, Promise<unknown>>;
}

/**
 * Reads `key` once per page load: the operations of one page get the same answer. Outside a page load, as on the
 * GraphQL endpoints, it reads every time. Only for reads; a page load changes no data.
 */
export function onceForPage<T>(context: GraphQLContext, key: string, read: () => Promise<T>): Promise<T> {
  const reads = context.pageReads;
  if (!reads) return read();
  let found = reads.get(key) as Promise<T> | undefined;
  if (!found) {
    found = read();
    // A failed read is not kept, so a later operation of the page tries again.
    found.catch(() => reads.delete(key));
    reads.set(key, found);
  }
  return found;
}

/**
 * Reads a field of many records of one answer in one query: the keys that GraphQL asks for while it resolves a list
 * are collected, and `read` runs once in the next microtask with all of them. Without it, a list of 50 records would
 * read 50 times. `kind` keeps the batches of different fields apart.
 */
export function batched<Value>(context: GraphQLContext, kind: string, key: string, read: (keys: string[]) => Promise<Map<string, Value>>): Promise<Value | undefined> {
  let batches = BATCHES.get(context);
  if (!batches) {
    batches = new Map();
    BATCHES.set(context, batches);
  }
  let batch = batches.get(kind) as Batch<Value> | undefined;
  if (!batch) {
    const keys = new Set<string>();
    const found = Promise.resolve().then(() => {
      // Later fields, as of the next level of the answer, start a new batch.
      batches.delete(kind);
      return read([...keys]);
    });
    batch = { keys, found };
    batches.set(kind, batch as Batch<unknown>);
  }
  batch.keys.add(key);
  return batch.found.then((values) => values.get(key));
}

interface Batch<Value> {
  keys: Set<string>;
  found: Promise<Map<string, Value>>;
}

const BATCHES = new WeakMap<GraphQLContext, Map<string, Batch<unknown>>>();
