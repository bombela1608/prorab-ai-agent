"use client";

import { FlaskConical } from "lucide-react";
import { useState } from "react";
import { Button } from "./button";
import { clearRecentRecords } from "./data/recent-records";
import { DEMO_BANNER_TARGET, SHOW_AROUND_EVENT } from "./demo-tour-events";
import { t } from "./messages";

/** Where the sign-up of a new company starts. */
export const SIGN_UP_PATH = "/account/sign-up";

export interface DemoBannerProps {
  /** The website of the product, which "Leave the demo" opens. */
  websiteUrl: string;
  /** Ends the demo session. Tests and stories replace it; the page uses the sign-out of the session. */
  endSession?: () => Promise<void>;
  /** Opens an address. Tests and stories replace it. */
  go?: (href: string) => void;
  /** Shows "Show me around", which starts the tour of the demo again (PILOT-F11). Only when the page has a tour. */
  showAround?: boolean;
}

/** Ends the session of the demo, as the sign-out of the person menu does. An answer that fails still leaves the page. */
async function signOut(): Promise<void> {
  try {
    // `Accept` without text/html: the route answers 204 instead of the redirect to the sign-in page.
    await fetch("/auth/sign-out", { method: "POST", headers: { accept: "application/json" } });
  } catch {
    // The session of the demo ends by itself after 4 hours (PILOT-B11); the visitor is not kept on the page.
  }
}

/**
 * The banner on every page of the demo company (PILOT-F10): the data is invented and changes are switched off.
 * "Create your company" and "Leave the demo" end the demo session first, so the next page is not shown as the demo.
 * See docs/wireframes/demo.svg.
 */
export function DemoBanner({ websiteUrl, endSession = signOut, go = (href) => window.location.assign(href), showAround = false }: DemoBannerProps) {
  const [leaving, setLeaving] = useState<"signUp" | "leave" | null>(null);
  const leave = async (to: "signUp" | "leave") => {
    setLeaving(to);
    try {
      clearRecentRecords();
    } catch {
      // Storage the browser blocks holds nothing of the demo.
    }
    await endSession();
    go(to === "signUp" ? SIGN_UP_PATH : websiteUrl);
  };

  return (
    <section
      aria-label={t("demo.banner.label")}
      data-tour={DEMO_BANNER_TARGET}
      className="mb-6 flex flex-col gap-3 rounded-card border border-brand/40 bg-brand-soft p-4 text-base text-text sm:flex-row sm:items-center"
    >
      <p className="flex flex-1 items-start gap-2">
        <FlaskConical aria-hidden size={20} className="mt-0.5 shrink-0 text-brand" />
        {t("demo.banner.text")}
      </p>
      <div className="flex flex-wrap gap-2">
        {showAround && (
          <Button tone="quiet" disabled={leaving !== null} onClick={() => window.dispatchEvent(new Event(SHOW_AROUND_EVENT))}>
            {t("demo.banner.showAround")}
          </Button>
        )}
        <Button tone="primary" pending={leaving === "signUp"} disabled={leaving === "leave"} onClick={() => void leave("signUp")}>
          {t("demo.banner.createCompany")}
        </Button>
        <Button tone="secondary" pending={leaving === "leave"} disabled={leaving === "signUp"} onClick={() => void leave("leave")}>
          {t("demo.banner.leave")}
        </Button>
      </div>
    </section>
  );
}
