"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { OnboardingCloseDocument } from "@/generated/graphql/staff";
import { ActionButton } from "@/ui/action-button";
import { useRunChange } from "@/ui/data/client";
import { t } from "@/ui/messages";
import { ProgressRing } from "@/ui/progress-ring";
import { Steps, type Step } from "@/ui/steps";
import { FROM_PARAM, FROM_START, type StepKey } from "./start-paths";

/** The four steps of the setup. The first open one is current. When all are done, the list can be closed. */
export function StartSteps({ steps }: { steps: { key: StepKey; done: boolean; url: string }[] }) {
  const run = useRunChange();
  const router = useRouter();
  const current = steps.find((step) => !step.done);
  const done = steps.filter((step) => step.done).length;
  const href = (step: { url: string }) => `${step.url}?${FROM_PARAM}=${FROM_START}`;
  const items: Step[] = steps.map((step) => ({
    key: step.key,
    label: t(`start.steps.${step.key}`),
    state: step.done ? "done" : step === current ? "current" : "next",
    href: href(step),
  }));

  return (
    <section className="relative isolate flex max-w-2xl flex-col gap-6 overflow-hidden rounded-card border border-border bg-linear-to-br from-brand-soft via-surface to-surface p-6 shadow-card sm:p-8">
      <span aria-hidden className="absolute -top-16 -right-16 -z-10 size-48 rounded-full bg-accent/15" />
      <span aria-hidden className="absolute -right-4 bottom-6 -z-10 size-16 rounded-full bg-logo/20" />
      {/* On a phone the ring stands above the steps, so their names keep the full width; from 640 px it is beside them. */}
      <div className="flex flex-col-reverse gap-4 sm:flex-row sm:items-start sm:justify-between">
        <Steps label={t("start.title")} steps={items} />
        <div className="flex items-center gap-3 sm:flex-col sm:gap-1">
          <ProgressRing done={done} total={steps.length} size="fluid" />
          <span className="text-sm text-text-muted">{t("start.progress", { done, total: steps.length })}</span>
        </div>
      </div>
      {current ? (
        <div className="flex flex-col items-start gap-2">
          <Link href={href(current)} className="inline-flex min-h-control-touch lg:min-h-control items-center rounded-pill bg-brand px-5 font-semibold text-on-brand hover:bg-brand-hover">
            {t(`start.continue.${current.key}`)}
          </Link>
          <p className="text-sm text-text-muted">{t("start.later")}</p>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-2">
          <p className="text-base text-text">{t("start.allDone")}</p>
          <ActionButton tone="primary" run={(key) => run(OnboardingCloseDocument, {}, "tenantSettingSet", key)} onDone={() => router.refresh()}>
            {t("start.close")}
          </ActionButton>
        </div>
      )}
    </section>
  );
}
