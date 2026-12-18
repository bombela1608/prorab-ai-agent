"use client";

import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { persistedExchange } from "@urql/exchange-persisted";
import { cacheExchange, Client, fetchExchange, Provider, useClient } from "urql";
import { IDEMPOTENCY_KEY_HEADER } from "@/platform/commands/header";
import { newId } from "@/platform/ids";
import { signInHref } from "@/platform/pages/return-to";
import { outcomeOf, type Outcome } from "./outcome";

/** How long to wait before the one retry after RATE_LIMITED, in ms. */
export const RATE_LIMIT_WAIT_MS = 2000;

/** urql for the client components of one company, at /t/{slug}/graphql. */
export function GraphQLProvider({ slug, children }: { slug: string; children: ReactNode }) {
  return <UrqlProvider url={`/t/${encodeURIComponent(slug)}/graphql`}>{children}</UrqlProvider>;
}

/** urql for the client components of the account pages, at /account/graphql. */
export function AccountGraphQLProvider({ children }: { children: ReactNode }) {
  return <UrqlProvider url="/account/graphql">{children}</UrqlProvider>;
}

function UrqlProvider({ url, children }: { url: string; children: ReactNode }) {
  const client = useMemo(
    () =>
      new Client({
        url,
        // Operations go by their hash. In production the server knows only the stored ones, so the text is never sent;
        // in development an unknown hash is answered by sending the text once.
        exchanges: [
          cacheExchange,
          // Mutations too: without enableForMutation urql sends their text, which production refuses (found by MVP-I2).
          persistedExchange({ enforcePersistedQueries: process.env.NODE_ENV === "production", preferGetForPersistedQueries: false, enableForMutation: true, enableForSubscriptions: true }),
          fetchExchange,
        ],
        // Live updates are subscriptions over server-sent events, sent by fetch like the rest. See docs/api/README.md.
        fetchSubscriptions: true,
        fetchOptions: { credentials: "same-origin" },
        requestPolicy: "cache-and-network",
      }),
    [url],
  );
  return <Provider value={client}>{children}</Provider>;
}

/** A new idempotency key. Each attempt to change something has one; retries use the same. */
export function newKey(): string {
  return newId();
}

/**
 * Runs a mutation with its idempotency key and reads the payload `field` into an outcome.
 * RATE_LIMITED waits and tries once more with the same key.
 */
export function useRunChange() {
  const client = useClient();
  return useCallback(
    async <Result, Variables extends Record<string, unknown>>(
      document: TypedDocumentNode<Result, Variables>,
      variables: Variables,
      field: keyof Result & string,
      key: string,
    ): Promise<Outcome<unknown>> => {
      const send = async () =>
        outcomeOf<unknown>(
          await client
            .mutation(document, variables, { fetchOptions: { headers: { [IDEMPOTENCY_KEY_HEADER]: key } }, requestPolicy: "network-only" })
            .toPromise(),
          field,
        );
      const first = await send();
      if (first.kind === "failed" && first.code === "RATE_LIMITED") {
        await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_WAIT_MS));
        return send();
      }
      return first;
    },
    [client],
  );
}

/** Opens sign-in and leads back to this page afterwards. */
export function goToSignIn(): void {
  window.location.assign(signInHref(`${window.location.pathname}${window.location.search}`));
}

interface Connection<Node> {
  nodes: readonly Node[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

/**
 * The rows of a list: the first page from the server component, and more on request.
 * A new first page, after a filter changed, starts the list again.
 */
export function useConnection<Result, Variables extends Record<string, unknown>, Node extends { id: string }>(
  document: TypedDocumentNode<Result, Variables>,
  initial: Connection<Node>,
  variables: Omit<Variables, "after">,
  pick: (result: Result) => Connection<Node>,
) {
  const client = useClient();
  const [more, setMore] = useState<{ base: Connection<Node>; pages: Connection<Node>[]; saved: Node[] }>({ base: initial, pages: [], saved: [] });
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<Outcome<never> | null>(null);
  const current = more.base === initial;
  const pages = useMemo(() => (current ? more.pages : []), [current, more]);
  const saved = useMemo(() => (current ? more.saved : []), [current, more]);
  const last = pages.at(-1) ?? initial;
  const nodes = useMemo(() => {
    const loaded = [initial, ...pages].flatMap((page) => page.nodes);
    const byId = new Map(saved.map((node) => [node.id, node]));
    const added = saved.filter((node) => !loaded.some((row) => row.id === node.id));
    return [...added, ...loaded.map((row) => byId.get(row.id) ?? row)];
  }, [initial, pages, saved]);

  const loadMore = useCallback(async () => {
    if (!last.pageInfo.hasNextPage || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    const result = await client.query(document, { ...variables, after: last.pageInfo.endCursor } as unknown as Variables, { requestPolicy: "network-only" }).toPromise();
    setLoadingMore(false);
    if (result.error || !result.data) {
      setError(result.error?.networkError ? { kind: "offline" } : outcomeOf<never>({ error: result.error, data: { x: {} } }, "x"));
      return;
    }
    const page = pick(result.data);
    setMore((state) => (state.base === initial ? { ...state, pages: [...state.pages, page] } : { base: initial, pages: [page], saved: [] }));
  }, [client, document, variables, initial, last, loadingMore, pick]);

  /**
   * Shows a saved record at once: a changed row in its place, a new one at the top.
   * The list is not loaded again, so nothing moves under the pointer; the next load puts it in order.
   */
  const upsert = useCallback(
    (node: Node) =>
      setMore((state) => {
        const base = state.base === initial ? state : { base: initial, pages: [], saved: [] };
        return { ...base, saved: [node, ...base.saved.filter((row) => row.id !== node.id)] };
      }),
    [initial],
  );

  return { nodes, hasNextPage: last.pageInfo.hasNextPage, loadMore, loadingMore, error, upsert };
}
