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
