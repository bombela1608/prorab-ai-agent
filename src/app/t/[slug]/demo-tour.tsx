"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { TOUR_OF_ROLE, demoTourSteps, type DemoRecordIds, type TourName } from "@/app/demo/tours";
import type { DemoRole } from "@/app/demo/paths";
import { startDemo } from "@/app/demo/start";
import { SHOW_AROUND_EVENT } from "@/ui/demo-tour-events";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { Tour, endTour, isTourRunning, restartTour } from "@/ui/tour";

/** The other role, which the last step of a tour offers to look as. */
const OTHER_ROLE: Record<TourName, DemoRole> = { office: "specialist", phone: "owner" };
const ACTION_LABEL = { office: "tour.takePhoneTour", phone: "tour.takeOfficeTour" } as const;
/** Sent when this component starts or ends a tour, so useRunning reads the session storage again. */
const CHANGED_EVENT = "demo:tour-changed";

function subscribe(changed: () => void) {
  window.addEventListener(CHANGED_EVENT, changed);
  return () => window.removeEventListener(CHANGED_EVENT, changed);
}

const changed = () => window.dispatchEvent(new Event(CHANGED_EVENT));

/** True while the tour is started and not ended in this browser tab. */
function useRunning(name: TourName): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isTourRunning(sessionStorage, name),
    () => false,
  );
}

export interface DemoTourProps {
  name: TourName;
  ids: DemoRecordIds;
}

/**
 * The tour of the demo company (PILOT-F11). It starts when /demo opened the role, and again with "Show me around" of
 * the demo banner. Its last step offers the tour of the other role, which signs in to the demo as that role.
 */
export function DemoTour({ name, ids }: DemoTourProps) {
  const path = usePathname() ?? "";
  const router = useRouter();
  const toast = useToast();
  const running = useRunning(name);
  // A new round mounts the tour again, so "Show me around" starts at step 1 also while a tour runs.
  const [round, setRound] = useState(0);
  const [switching, setSwitching] = useState(false);

  // "Show me around" opens the page of step 1, so the tour starts there and not with "Continue the tour".
  const firstPage = demoTourSteps(name, ids, undefined)[0]?.path;
  const here = useRef(path);
  useEffect(() => {
    here.current = path;
  }, [path]);
  useEffect(() => {
    const showAround = () => {
      restartTour(name);
      setRound((before) => before + 1);
      changed();
      if (firstPage && firstPage !== here.current) router.push(firstPage);
    };
    window.addEventListener(SHOW_AROUND_EVENT, showAround);
    return () => window.removeEventListener(SHOW_AROUND_EVENT, showAround);
  }, [name, firstPage, router]);

  const lookAsOther = useCallback(async () => {
    if (switching) return;
    setSwitching(true);
    const role = OTHER_ROLE[name];
    const result = await startDemo(role);
    if (result.kind !== "opened") {
      setSwitching(false);
      toast({ tone: "danger", message: t("tour.switchFailed") });
      return;
    }
    endTour(name);
    restartTour(TOUR_OF_ROLE[role]);
    window.location.assign(result.url);
  }, [name, switching, toast]);

  if (!running) return null;
  const steps = demoTourSteps(name, ids, { label: t(ACTION_LABEL[name]), onClick: () => void lookAsOther() });
  return <Tour key={round} steps={steps} name={name} path={path} onNavigate={(next) => router.push(next)} onEnd={changed} />;
}
