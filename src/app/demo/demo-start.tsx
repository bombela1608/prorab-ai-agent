"use client";

import Link from "next/link";
import { useState } from "react";
import { ACCOUNT_PATHS } from "@/app/account/addresses";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { t } from "@/ui/messages";
import { restartTour } from "@/ui/tour";
import type { DemoRole } from "./paths";
import { signOutAndStartDemo, startDemo, type DemoStartResult } from "./start";
import { TOUR_OF_ROLE } from "./tours";

/** What /demo shows: the choice of the role, the same after a demo has ended, or that the demo is switched off. */
export type DemoPageState = "start" | "ended" | "off";

export interface DemoStartProps {
  state: DemoPageState;
  /** The email of the login signed in in this browser, for the question before signing out. Null without a session. */
  signedInAs: string | null;
  /** Opens the first page of the role. Stories replace it, so they stay on the page. */
  open?: (url: string) => void;
}

type Failure = Exclude<DemoStartResult, { kind: "opened" } | { kind: "signedIn" } | { kind: "off" }>;

const ROLES: { role: DemoRole; title: "demo.start.ownerTitle" | "demo.start.specialistTitle"; text: "demo.start.ownerText" | "demo.start.specialistText" }[] = [
  { role: "owner", title: "demo.start.ownerTitle", text: "demo.start.ownerText" },
  { role: "specialist", title: "demo.start.specialistTitle", text: "demo.start.specialistText" },
];

function failureText(failure: Failure): string {
  if (failure.kind === "tooMany") return t("demo.start.tooMany", { minutes: failure.minutes });
  if (failure.kind === "offline") return t("demo.start.offline");
  return t("demo.start.failed");
}

const openPage = (url: string) => window.location.assign(url);

/** The start page of the demo, as the wireframe docs/wireframes/demo-start.svg. See PILOT-F10. */
export function DemoStart({ state, signedInAs, open = openPage }: DemoStartProps) {
  const [off, setOff] = useState(state === "off");
  const [pending, setPending] = useState<DemoRole | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  // The role chosen while a real login is signed in. It stays through the question.
  const [asking, setAsking] = useState<DemoRole | null>(null);

  async function run(role: DemoRole, call: (role: DemoRole) => Promise<DemoStartResult>) {
    setPending(role);
    setFailure(null);
    const result = await call(role);
    if (result.kind === "opened") {
      // The tour of the role starts on the first page (PILOT-F11). Storage the browser blocks only leaves the tour out.
      try {
        restartTour(TOUR_OF_ROLE[role]);
      } catch {
        // The demo works without the tour.
      }
      open(result.url);
      return;
    }
    setPending(null);
    setAsking(result.kind === "signedIn" ? role : null);
    if (result.kind === "off") setOff(true);
    else if (result.kind !== "signedIn") setFailure(result);
  }

  return (
    <div className="flex min-h-screen flex-col items-center bg-page px-4 py-8 font-body text-text sm:justify-center">
      <header>
        <p className="mb-6 font-brand text-2xl font-bold text-brand">{t("common.appName")}</p>
      </header>
      <main className="w-full max-w-3xl rounded-card border border-border bg-surface p-6 shadow-card sm:p-8">
        <h1 className="mb-4 text-2xl font-semibold">{t("demo.start.title")}</h1>
        {off ? (
          <Callout
            live
            title={t("demo.start.offTitle")}
            action={
              <Link href={ACCOUNT_PATHS.signUp} className="font-medium text-brand underline">
                {t("demo.start.createCompany")}
              </Link>
            }
          >
            <p>{t("demo.start.off")}</p>
          </Callout>
        ) : (
          <>
            {state === "ended" && (
              <Callout tone="warning" title={t("demo.start.endedTitle")} className="mb-4">
                <p>{t("demo.start.ended")}</p>
              </Callout>
            )}
            <p className="mb-6 text-base text-text-muted">{t("demo.start.intro")}</p>
            {failure && (
              <Callout tone="danger" live className="mb-6">
                <p>{failureText(failure)}</p>
              </Callout>
            )}
            <div className="grid gap-6 sm:grid-cols-2">
              {ROLES.map(({ role, title, text }, index) => (
                <section key={role} aria-labelledby={`demo-${role}`} className="flex flex-col items-start gap-3">
                  <h2 id={`demo-${role}`} className="text-lg font-semibold">
                    {t(title)}
                  </h2>
                  <p className="text-base text-text-muted">{t(text)}</p>
                  {/* One main button on a page: the owner's tour shows the most. */}
                  <Button tone={index === 0 ? "primary" : "secondary"} pending={pending === role} disabled={pending !== null && pending !== role} onClick={() => run(role, startDemo)}>
                    {t(title)}
                  </Button>
                </section>
              ))}
            </div>
            <p className="mt-8 text-sm text-text-muted">{t("demo.start.privacy")}</p>
          </>
        )}
      </main>
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(next) => {
          if (!next) setAsking(null);
        }}
        title={t("demo.start.signedInTitle")}
        consequence={signedInAs ? t("demo.start.signedIn", { email: signedInAs }) : t("demo.start.signedInNoEmail")}
        confirmLabel={t("demo.start.signOutAndOpen")}
        pending={pending !== null}
        onConfirm={() => {
          if (asking) void run(asking, signOutAndStartDemo);
        }}
      />
    </div>
  );
}
