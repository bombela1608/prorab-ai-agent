"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { ScheduleChangedDocument } from "@/generated/graphql/staff";
import { useLive } from "@/ui/data/live";

/** Messages that come close together load the page once. */
const LIVE_RELOAD_MS = 200;
const ALL_LOCATIONS = { locationId: null };

/** Loads the page again when a visit of this person changes, as when the office moves, gives or cancels one (MVP-F8). */
export function useScheduleRefresh() {
  const router = useRouter();
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const reloadSoon = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => router.refresh(), LIVE_RELOAD_MS);
  }, [router]);
  useLive(ScheduleChangedDocument, ALL_LOCATIONS, reloadSoon, reloadSoon);
}
