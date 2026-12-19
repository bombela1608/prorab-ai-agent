// The records last opened from the search (PILOT-F9), kept on this device per membership and deleted at sign-out.
// The browser may block its storage, as a private window or a policy does: then nothing is kept, and the search works
// without the list.

/** A record as the search showed it. */
export interface RecentRecord {
  type: string;
  id: string;
  label: string;
  detail: string | null;
}

/** Records the search keeps, as PILOT-F9 decides. */
export const RECENT_RECORDS_MAX = 5;

/** Start of the key of each membership in the storage of the browser. */
const KEY_PREFIX = "prorab.search.recent.";

type KeyStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** The storage of the browser, or null where there is none or it is blocked. */
function browserStorage(): KeyStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is RecentRecord {
  const entry = value as RecentRecord | null;
  return typeof entry?.type === "string" && typeof entry.id === "string" && typeof entry.label === "string";
}

/** The records last opened by a member, newest first. */
export function recentRecords(memberId: string, storage: KeyStorage | null = browserStorage()): RecentRecord[] {
  try {
    const kept: unknown = JSON.parse(storage?.getItem(`${KEY_PREFIX}${memberId}`) ?? "[]");
    return Array.isArray(kept) ? kept.filter(isRecord).slice(0, RECENT_RECORDS_MAX) : [];
  } catch {
    return [];
  }
}

/** Puts a record first in the list of a member, once, and keeps RECENT_RECORDS_MAX. Returns the new list. */
export function rememberRecord(memberId: string, record: RecentRecord, storage: KeyStorage | null = browserStorage()): RecentRecord[] {
  const list = [record, ...recentRecords(memberId, storage).filter((entry) => entry.type !== record.type || entry.id !== record.id)].slice(0, RECENT_RECORDS_MAX);
  try {
    storage?.setItem(`${KEY_PREFIX}${memberId}`, JSON.stringify(list));
  } catch {
    // A full or blocked storage keeps nothing; the search still works.
  }
  return list;
}

/** Deletes the lists of every membership on this device, at sign-out: the next person on a shared device sees none. */
export function clearRecentRecords(storage: KeyStorage | null = browserStorage()): void {
  try {
    if (!storage) return;
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(KEY_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Nothing could be kept where nothing can be read.
  }
}
