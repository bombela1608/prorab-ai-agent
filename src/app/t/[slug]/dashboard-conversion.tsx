import Link from "next/link";
import { BarList, shareOf, type BarRow } from "@/ui/charts/bar-list";
import { DashboardBlock } from "@/ui/dashboard-block";
import { t } from "@/ui/messages";
import type { DashboardNumbersData } from "./dashboard-numbers";
import { funnelHref, leadsHref, type FunnelStep } from "./leads/lead-shared";

// The block "Last 30 days" of the start page (PILOT-F7.D16): a funnel of leads created, leads with a sent quote and
// leads won, each the count of its leads list with its share of the first; a bar opens that list.

const BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-control border border-border-input bg-surface px-4 font-medium text-text hover:bg-surface-muted";

/** The sign of a share that has no base: no leads, so no share. */
export const NO_SHARE = "-";

const leads = (count: number) => (count === 1 ? t("start.leadsOne") : t("start.leadsMany", { count: String(count) }));

/** The bars of the funnel; the quoted one only when the person may read quotes. */
export function conversionRows(conversion: NonNullable<DashboardNumbersData["conversion"]>, slug: string): BarRow[] {
  const days = { from: conversion.from, to: conversion.to };
  const steps: { key: FunnelStep; name: string; value: number }[] = [
    { key: "created" as const, name: t("start.funnelCreated"), value: conversion.leads },
    ...(conversion.quoted === null || conversion.quoted === undefined ? [] : [{ key: "quoted" as const, name: t("start.funnelQuoted"), value: conversion.quoted }]),
    { key: "won" as const, name: t("start.funnelWon"), value: conversion.won },
  ];
  return steps.map((step) => ({
    key: step.key,
    name: step.name,
    value: step.value,
    text: leads(step.value),
    share: conversion.leads > 0 ? shareOf(step.value, conversion.leads) : NO_SHARE,
    href: funnelHref(slug, days, step.key),
  }));
}

/**
 * The conversion of the last 30 days in a block of the dashboard, or the first step when there is no lead. `conversion`
 * null means the numbers failed; the page shows the block only with lead.read.
 */
export function ConversionFunnel({ conversion, slug, className }: { conversion: DashboardNumbersData["conversion"] | null; slug: string; className?: string }) {
  const rows = conversion ? conversionRows(conversion, slug) : null;
  return (
    <DashboardBlock
      title={t("start.last30Days")}
      href={leadsHref(slug)}
      state={rows ? "ready" : "error"}
      empty={
        conversion && conversion.leads === 0
          ? {
              text: t("start.noLeads30"),
              action: (
                <Link href={`${leadsHref(slug)}?lead=new`} className={BUTTON}>
                  {t("start.newLead")}
                </Link>
              ),
            }
          : null
      }
      size="tall"
      className={className}
    >
      {rows && (
        <div className="p-4">
          <BarList rows={rows} title={t("start.last30Days")} nameHeader={t("start.funnelStep")} valueHeader={t("start.leads")} shareHeader={t("start.share")} />
        </div>
      )}
    </DashboardBlock>
  );
}
