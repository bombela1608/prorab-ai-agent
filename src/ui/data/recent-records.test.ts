import { describe, expect, it } from "vitest";
import { clearRecentRecords, recentRecords, rememberRecord, RECENT_RECORDS_MAX, type RecentRecord } from "./recent-records";

// PILOT-F9: the search keeps the last 5 opened records on this device and deletes them at sign-out.

function memoryStorage(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    key: (index: number) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
    map,
  };
}

const record = (id: string): RecentRecord => ({ type: "CUSTOMER", id, label: `Customer ${id}`, detail: null });

describe("recent records", () => {
  it("keeps the last 5 opened records, newest first, each once", () => {
    const storage = memoryStorage();
    for (const id of ["1", "2", "3", "4", "5", "6", "3"]) rememberRecord("member", record(id), storage);
    expect(recentRecords("member", storage).map((entry) => entry.id)).toEqual(["3", "6", "5", "4", "2"]);
    expect(recentRecords("member", storage)).toHaveLength(RECENT_RECORDS_MAX);
  });

  it("keeps the lists of two memberships apart", () => {
    const storage = memoryStorage();
    rememberRecord("alpha-member", record("1"), storage);
    expect(recentRecords("beta-member", storage)).toEqual([]);
  });

  it("deletes the lists of every membership at sign-out and leaves other keys", () => {
    const storage = memoryStorage({ other: "kept" });
    rememberRecord("alpha-member", record("1"), storage);
    rememberRecord("beta-member", record("2"), storage);
    clearRecentRecords(storage);
    expect([...storage.map.keys()]).toEqual(["other"]);
  });

  it("works without storage and with broken data", () => {
    expect(rememberRecord("member", record("1"), null)).toEqual([record("1")]);
    expect(recentRecords("member", null)).toEqual([]);
    expect(recentRecords("member", memoryStorage({ "prorab.search.recent.member": "{broken" }))).toEqual([]);
    expect(() => clearRecentRecords(null)).not.toThrow();
  });
});
