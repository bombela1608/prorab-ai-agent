"use client";

import { Building2, Check, FileText, MessagesSquare, UserPlus, Users, Wrench, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { GettingStartedHideDocument } from "@/generated/graphql/staff";
import { ActionButton } from "@/ui/action-button";
import { DashboardBlock, type DashboardBlockState } from "@/ui/dashboard-block";
import { useRunChange } from "@/ui/data/client";
import { t } from "@/ui/messages";
import { ProgressRing } from "@/ui/progress-ring";
import { showsGettingStarted, type GettingStartedCard } from "./dashboard-start-model";

// The card Getting started at the top of the dashboard (PILOT-F7.D19, #529): six steps of a new company, each done once
// its record exists. The first open step is the main button to its page. Hide closes it for this person; it is gone by
// itself once all six are done.

const PRIMARY = "inline-flex min-h-control-touch shrink-0 items-center rounded-pill bg-brand px-4 font-semibold text-on-brand hover:bg-brand-hover lg:min-h-control";
/** The icon of each step, in the tile of an open step. */
const STEP_ICONS: Record<string, LucideIcon> = { COMPANY: Building2, SERVICE: Wrench, TEAM: UserPlus, CUSTOMER: Users, CHAT: MessagesSquare, INVOICE: FileText };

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
      <div className="flex items-center gap-4 px-4 pt-3">
        <ProgressRing done={done} total={total} />
        <div aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-success-soft">
          <div className="h-full rounded-full bg-success" style={{ width: `${(done / total) * 100}%` }} />
        </div>
      </div>
      <ol className="flex flex-col divide-y divide-border py-2">
        {card.steps.map((step) => (
          <li key={step.key} className={ROW}>
            <span className="flex items-center gap-3">
              <StepMark step={step} next={step === next} />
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

/** A check in a success circle once done; before that the icon of the step in a soft tile, brand for the next one. */
function StepMark({ step, next }: { step: GettingStartedCard["steps"][number]; next: boolean }) {
  if (step.done) {
    return (
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-success text-on-brand">
        <Check size={16} />
      </span>
    );
  }
  const Icon = STEP_ICONS[step.key] ?? Check;
  return (
    <span aria-hidden className={next ? "flex size-8 shrink-0 items-center justify-center rounded-control bg-brand-soft text-brand ring-2 ring-brand" : "flex size-8 shrink-0 items-center justify-center rounded-control bg-surface-muted text-text-muted"}>
      <Icon size={16} />
    </span>
  );
}
