"use client";

import { useEffect } from "react";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { goToSignIn } from "@/ui/data/client";
import { t } from "@/ui/messages";
import type { Steps } from "./use-steps";

/** Keeps the pages under /t/{slug}/work on this phone for use without a connection (public/work-sw.js). */
export function useKeptPages(slug: string) {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/work-sw.js", { scope: `/t/${encodeURIComponent(slug)}/work` }).catch(() => undefined);
  }, [slug]);
}

/**
 * What waits on the phone: no connection with the time of the shown data, how many steps will be sent later, an ended
 * session, and steps that stopped with their reason (MVP-F8).
 */
export function SyncStatus({ steps, loadedAt, zone, labelOf }: { steps: Steps; loadedAt: string; zone: string; labelOf: (visitId: string) => string | null }) {
  const time = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(loadedAt));
  const count = steps.waiting.length - steps.waiting.filter((step) => steps.stopped.some((stop) => stop.group === step.visitId)).length;
  const waitingText = count === 1 ? t("work.waitingOne") : t("work.waitingMany", { count });
  return (
    <div className="flex flex-col gap-2">
      {(!steps.online || count > 0) && (
        <Callout tone={steps.online ? "info" : "warning"} live>
          {!steps.online && <span>{t("work.offline", { time })} </span>}
          {count > 0 && <span>{waitingText}</span>}
        </Callout>
      )}
      {steps.signIn && (
        <Callout tone="warning" live action={<Button onClick={goToSignIn}>{t("work.signIn")}</Button>}>
          {t("work.signInToSend")}
        </Callout>
      )}
      {steps.stopped.map((stop) => (
        <Callout
          key={stop.group}
          tone="danger"
          live
          title={labelOf(stop.group) ? `${t("work.stoppedTitle")}: ${labelOf(stop.group)}` : t("work.stoppedTitle")}
          action={<Button onClick={() => void steps.discard(stop.group)}>{t("work.removeStopped")}</Button>}
        >
          {stop.text}
        </Callout>
      ))}
    </div>
  );
}
