"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { OnboardingCloseDocument } from "@/generated/graphql/staff";
import { ActionButton } from "@/ui/action-button";
import { useRunChange } from "@/ui/data/client";
import { t } from "@/ui/messages";
import { Steps, type Step } from "@/ui/steps";
import { FROM_PARAM, FROM_START, STEP_PATHS, type StepKey } from "./start-paths";

/** The four steps of the setup. The first open one is current. When all are done, the list can be closed. */
export function StartSteps({ slug, steps }: { slug: string; steps: { key: StepKey; done: boolean }[] }) {
  const run = useRunChange();
  const router = useRouter();
  const current = steps.find((step) => !step.done);
  const href = (key: StepKey) => `/t/${encodeURIComponent(slug)}${STEP_PATHS[key]}?${FROM_PARAM}=${FROM_START}`;
  const items: Step[] = steps.map((step) => ({
    key: step.key,
    label: t(`start.steps.${step.key}`),
    state: step.done ? "done" : step === current ? "current" : "next",
    href: href(step.key),
  }));

  return (
    <section className="flex max-w-xl flex-col gap-6 rounded-card border border-border bg-surface p-6">
      <Steps label={t("start.title")} steps={items} />
      {current ? (
        <div className="flex flex-col items-start gap-2">
          <Link href={href(current.key)} className="inline-flex min-h-control items-center rounded-control bg-brand px-4 font-medium text-on-brand hover:bg-brand-hover">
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
