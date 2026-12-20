"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useClient } from "urql";
import { InboxWaitingCountDocument } from "@/generated/graphql/staff";
import { useSetMenuCount } from "@/ui/data/menu-counts";
import { INBOX_MENU_KEY } from "@/ui/menu";

/**
 * Counts the waiting conversations again after each move to another page (#174), into the shared count of the menu.
 * The layout counts them once and a move does not load it again; the bell counts them only every 30 seconds, and only
 * for those who answer customers. Cost: one `InboxWaitingCount` per move, for those who read the inbox.
 */
export function MenuCountRefresh({ readsInbox }: { readsInbox: boolean }) {
  const client = useClient();
  const pathname = usePathname();
  const setMenuCount = useSetMenuCount();
  const first = useRef<string | null>(pathname);
  // Only the answer to the newest request counts, so a slow answer does not replace a newer one.
  const latest = useRef(0);

  useEffect(() => {
    // The layout has just counted for the first page.
    if (!readsInbox || first.current === pathname) return;
    first.current = null;
    const request = ++latest.current;
    void client
      .query(InboxWaitingCountDocument, {}, { requestPolicy: "network-only" })
      .toPromise()
      .then((result) => {
        const total = result.data?.conversations.totalCount;
        // A failed count keeps the last known number.
        if (request === latest.current && typeof total === "number") setMenuCount(INBOX_MENU_KEY, total);
      });
  }, [client, pathname, readsInbox, setMenuCount]);
  return null;
}
