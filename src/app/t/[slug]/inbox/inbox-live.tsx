"use client";

import { createContext, useContext } from "react";
import type { InboxRow } from "./inbox-shared";

// The newest version of each conversation that arrived live (#164). The list listens once and shares what it hears
// with the open conversation, so each tab has one subscription to conversationUpdated, not two. The open conversation
// shares the answers of its own changes back, so the list follows without loading the page again (#109).

interface LiveRows {
  rows: ReadonlyMap<string, InboxRow>;
  share: (row: InboxRow) => void;
}

const LiveRows = createContext<LiveRows>({ rows: new Map(), share: () => {} });

export const LiveRowsProvider = LiveRows.Provider;

/** The newest version of a conversation pushed live, or null if none came since the page loaded. */
export function useLiveRow(id: string): InboxRow | null {
  return useContext(LiveRows).rows.get(id) ?? null;
}

/** Gives the list a newer version of a conversation, as if it had arrived live. */
export function useShareRow(): (row: InboxRow) => void {
  return useContext(LiveRows).share;
}
