"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

// Numbers beside menu entries that change while a page stays open, such as the waiting conversations of the inbox
// (#164). The layout loads them with the page; a part of the page that counts again shares the newer number here,
// so the menu, the tab of the inbox and the title of the tab agree.

interface MenuCounts {
  counts: Readonly<Record<string, number>>;
  set: (key: string, count: number) => void;
}

const Context = createContext<MenuCounts | null>(null);
const NONE: Record<string, number> = {};

/**
 * Keeps the numbers counted on the page. `loaded` are the numbers of the last page load: when they change, they are
 * newer than anything counted before, which is dropped.
 */
export function MenuCountsProvider({ loaded, children }: { loaded: Readonly<Record<string, number | undefined>>; children: ReactNode }) {
  const [state, setState] = useState<{ loaded: typeof loaded; counts: Record<string, number> }>({ loaded, counts: {} });
  const counts = state.loaded === loaded ? state.counts : NONE;
  const set = useCallback((key: string, count: number) => setState((current) => ({ loaded, counts: { ...(current.loaded === loaded ? current.counts : {}), [key]: count } })), [loaded]);
  const value = useMemo(() => ({ counts: { ...definedOnly(loaded), ...counts }, set }), [loaded, counts, set]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

function definedOnly(values: Readonly<Record<string, number | undefined>>): Record<string, number> {
  return Object.fromEntries(Object.entries(values).filter((entry): entry is [string, number] => typeof entry[1] === "number"));
}

/** The newest numbers of the menu entries, by key. Empty outside a MenuCountsProvider. */
export function useMenuCounts(): Readonly<Record<string, number>> {
  return useContext(Context)?.counts ?? NONE;
}

/** The newest number of a menu entry, or undefined outside a MenuCountsProvider or without one. */
export function useMenuCount(key: string): number | undefined {
  return useContext(Context)?.counts[key];
}

/** Shares a newer number of a menu entry. Does nothing outside a MenuCountsProvider. */
export function useSetMenuCount(): (key: string, count: number) => void {
  const context = useContext(Context);
  return useMemo(() => context?.set ?? (() => {}), [context]);
}
