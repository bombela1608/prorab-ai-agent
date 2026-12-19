"use client";

import { createContext, useContext } from "react";
import type { InboxRow } from "./inbox-shared";

// The newest version of each conversation that arrived live (#164). The list listens once and shares what it hears
// with the open conversation, so each tab has one subscription to conversationUpdated, not two.

const LiveRows = createContext<ReadonlyMap<string, InboxRow>>(new Map());

export const LiveRowsProvider = LiveRows.Provider;

/** The newest version of a conversation pushed live, or null if none came since the page loaded. */
export function useLiveRow(id: string): InboxRow | null {
  return useContext(LiveRows).get(id) ?? null;
}
