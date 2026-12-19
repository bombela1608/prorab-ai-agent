"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useClient } from "urql";
import { SearchDocument, type SearchQuery } from "@/generated/graphql/staff";
import { SEARCH_MIN_CHARS } from "@/modules/search/parts";
import { recentRecords, rememberRecord, type RecentRecord } from "@/ui/data/recent-records";
import { useShell } from "@/ui/data/shell";
import type { MenuGroup } from "@/ui/menu";
import { SearchDialog, type SearchAnswer, type SearchEntry } from "@/ui/search-dialog";
import { menuPages, recentEntries, recordOf, resultGroups } from "./search-links";

/**
 * The search in the top bar of every page of a company (PILOT-F9), with `search` of PILOT-B10.
 * Cost: one `search` per pause in typing of 2 characters or more; nothing while the dialog is closed.
 */
export function ShellSearch({ menu }: { menu: MenuGroup[] }) {
  const client = useClient();
  const { slug, memberId } = useShell();
  const results = useRef<SearchQuery["search"]>([]);
  // Read from the device in the first render of the client only: the server has no list, so it shows none.
  const [recent, setRecent] = useState<RecentRecord[]>(() => (typeof window === "undefined" ? [] : recentRecords(memberId)));
  const pages = useMemo(() => menuPages(menu), [menu]);

  const find = useCallback(
    async (text: string): Promise<SearchAnswer> => {
      const result = await client.query(SearchDocument, { text }, { requestPolicy: "network-only" }).toPromise();
      const failure = result.error?.graphQLErrors[0];
      if (failure) return { kind: "failed", reference: typeof failure.extensions?.requestId === "string" ? failure.extensions.requestId : null };
      if (result.error?.networkError || !result.data) return result.error?.networkError ? { kind: "offline" } : { kind: "failed", reference: null };
      results.current = result.data.search;
      return { kind: "ok", groups: resultGroups(slug, result.data.search) };
    },
    [client, slug],
  );

  const open = (entry: SearchEntry) => {
    const record = recordOf(entry, results.current, recent);
    if (record) setRecent(rememberRecord(memberId, record));
  };

  return <SearchDialog find={find} pages={pages} recent={recentEntries(slug, recent)} onOpen={open} minChars={SEARCH_MIN_CHARS} />;
}
