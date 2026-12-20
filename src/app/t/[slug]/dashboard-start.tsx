"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { GettingStartedHideDocument } from "@/generated/graphql/staff";
import { ActionButton } from "@/ui/action-button";
import { DashboardBlock, type DashboardBlockState } from "@/ui/dashboard-block";
import { useRunChange } from "@/ui/data/client";
import { t } from "@/ui/messages";
import { showsGettingStarted, type GettingStartedCard } from "./dashboard-start-model";

// The card Getting started at the top of the dashboard (PILOT-F7.D19, #529): six steps of a new company, each done once
// its record exists. The first open step is the main button to its page. Hide closes it for this person; it is gone by
// itself once all six are done.

const PRIMARY = "inline-flex min-h-control-touch shrink-0 items-center rounded-control bg-brand px-4 font-medium text-on-brand hover:bg-brand-hover lg:min-h-control";
const ROW = "flex min-h-control-touch flex-wrap items-center justify-between gap-3 px-4 py-2";

/** The card on the page, with Hide sending the change. */
export function GettingStarted({ card, className }: { card: GettingStartedCard | null; className?: string }) {
  const run = useRunChange();
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  const hide = (
    <ActionButton touch run={(key) => run(GettingStartedHideDocument, {}, "gettingStartedHide", key)} onDone={() => setHidden(true)}>
      {t("dashboard.start.hide")}
    </ActionButton>
  );
  return <GettingStartedView card={card} hide={hide} className={className} />;
}

/** The card in its states; `hide` is the button that closes it. */
export function GettingStartedView({ card, state = "ready", hide, className }: { card: GettingStartedCard | null; state?: DashboardBlockState; hide?: ReactNode; className?: string }) {
  if (state === "ready" && card && !showsGettingStarted(card)) return null;
  if (state !== "ready" || !card) return <DashboardBlock title={t("dashboard.start.title")} state={card ? state : "error"} size="tall" className={className} />;

  const done = card.steps.filter((step) => step.done).length;
  const total = card.steps.length;
  const next = card.steps.find((step) => !step.done);
  const progress = t("dashboard.start.progress", { done, total });
  return (
    <DashboardBlock title={t("dashboard.start.title")} badge={<span className="text-sm font-normal text-text-muted">{progress}</span>} size="tall" className={className}>
      <div className="flex flex-col gap-2 px-4 pt-3">
        <div aria-hidden className="h-2 overflow-hidden rounded-full bg-surface-muted">
          <div className="h-full rounded-full bg-success" style={{ width: `${(done / total) * 100}%` }} />
        </div>
      </div>
      <ol className="flex flex-col divide-y divide-border py-2">
        {card.steps.map((step) => (
          <li key={step.key} className={ROW}>
            <span className="flex items-center gap-3">
              <span
                aria-hidden
                className={
                  step.done
                    ? "flex size-6 shrink-0 items-center justify-center rounded-full bg-success text-on-brand"
                    : "flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-border-input"
                }
              >
                {step.done && <Check size={14} />}
              </span>
              <span className="text-base text-text">{t(`dashboard.start.steps.${step.key}`)}</span>
            </span>
            {step.done ? (
              <span className="text-sm font-medium text-success">{t("dashboard.start.done")}</span>
            ) : step === next ? (
              <Link href={step.url} className={PRIMARY}>
                {t(`dashboard.start.actions.${step.key}`)}
              </Link>
            ) : (
              <Link href={step.url} className="inline-flex min-h-control-touch items-center text-sm font-medium text-brand underline lg:min-h-control">
                {t("dashboard.start.open")}
                <span className="sr-only">: {t(`dashboard.start.steps.${step.key}`)}</span>
              </Link>
            )}
          </li>
        ))}
      </ol>
      <div className="mt-auto flex justify-end border-t border-border px-4 py-2">
        {hide}
      </div>
    </DashboardBlock>
  );
}
