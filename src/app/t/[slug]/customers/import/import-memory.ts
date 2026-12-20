import { useMemo, useSyncExternalStore } from "react";
import type { SavedColumns } from "./import-file";

// The last import of a member in this tab (PILOT-F7): its job, to open it again after leaving the page, and the fields
// chosen for its columns, to read a corrected report as the file was read. Kept in the storage of the tab, which ends
// with the tab; a browser that blocks it keeps nothing, and the import works without.

const KEY_PREFIX = "prorab.import.";

export interface LastImport {
  jobId: string;
  columns: SavedColumns;
}

function tabStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

const noChanges = () => () => {};

/** The last import of the member in this tab; null on the server and in the first render. */
export function useLastImport(memberId: string): LastImport | null {
  const text = useSyncExternalStore(
    noChanges,
    () => readText(memberId),
    () => null,
  );
  return useMemo(() => parseLast(text), [text]);
}

function readText(memberId: string): string | null {
  try {
    return tabStorage()?.getItem(`${KEY_PREFIX}${memberId}`) ?? null;
  } catch {
    return null;
  }
}

function parseLast(text: string | null): LastImport | null {
  try {
    const kept = JSON.parse(text ?? "null") as LastImport | null;
    return kept && typeof kept.jobId === "string" && typeof kept.columns === "object" && kept.columns !== null ? kept : null;
  } catch {
    return null;
  }
}

export function rememberImport(memberId: string, last: LastImport): void {
  try {
    tabStorage()?.setItem(`${KEY_PREFIX}${memberId}`, JSON.stringify(last));
  } catch {
    // A full or blocked storage keeps nothing.
  }
}
