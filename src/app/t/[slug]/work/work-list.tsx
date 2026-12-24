"use client";

import { CalendarDays, ChevronRight } from "lucide-react";
import Link from "next/link";
import { dateInZone } from "@/platform/time/zones";
import { EmptyState } from "@/ui/empty-state";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { StatusBadge } from "@/ui/status-badge";
import { useScheduleRefresh } from "./live-refresh";
import { SyncStatus, useKeptPages } from "./sync-status";
import { useSteps } from "./use-steps";
import { addressText, customerOf, groupVisits, placeOf, servicesOf, visitCount, withWaiting, type WorkVisit } from "./work-model";
import { workVisitHref } from "./work-paths";
import { TOUR_TARGET } from "@/app/demo/tour-targets";

function VisitCard({ slug, visit, zone }: { slug: string; visit: WorkVisit; zone: string }) {
  const time = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const place = placeOf(visit);
  return (
    <li>
      <Link
        href={workVisitHref(slug, visit.id)}
        className="flex min-h-control-touch lg:min-h-control items-center gap-3 rounded-card border border-border bg-surface p-4 text-text hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-semibold">
            {time.format(new Date(visit.startsAt))} · {servicesOf(visit) || customerOf(visit)}
          </span>
          <span className="text-text-muted">
            {customerOf(visit)}
            {place ? ` · ${addressText(place)}` : ""}
          </span>
          <StatusBadge machine="appointment" state={visit.status} className="self-start" />
        </span>
        <ChevronRight aria-hidden size={20} className="shrink-0 text-text-muted" />
      </Link>
    </li>
  );
}

/** The visits of a specialist, by day, and the finished ones below. Changes of the office appear without a reload. */
export function WorkList({
  slug,
  zone,
  linked,
  visits: loaded,
  memberId,
  loadedAt,
}: {
  slug: string;
  zone: string;
  linked: boolean;
  visits: WorkVisit[];
  memberId: string;
  loadedAt: string;
}) {
  useScheduleRefresh();
  useKeptPages(slug);
  const steps = useSteps(memberId);
  // Steps that wait on the phone show at once.
  const visits = loaded.map((visit) => withWaiting(steps.latest(visit), steps.sending));
  const labelOf = (visitId: string) => {
    const visit = visits.find((entry) => entry.id === visitId);
    return visit ? servicesOf(visit) || customerOf(visit) : null;
  };
  const { days, over } = groupVisits(visits, zone);
  const today = dateInZone(new Date(), zone);
  const dayTitle = (date: string) =>
    date === today ? t("work.today") : new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" }).format(new Date(`${date}T12:00:00Z`));

  if (!linked) {
    return (
      <>
        <PageHeader title={t("work.title")} />
        <EmptyState icon={<CalendarDays size={32} />} title={t("work.title")} description={t("work.noEmployee")} />
      </>
    );
  }
  return (
    <>
      <PageHeader title={t("work.title")} />
      <div className="mb-4">
        <SyncStatus steps={steps} loadedAt={loadedAt} zone={zone} labelOf={labelOf} />
      </div>
      {days.length === 0 && <EmptyState icon={<CalendarDays size={32} />} title={t("work.noVisits")} description={t("work.noVisitsHint")} />}
      {days.map((day, index) => (
        <section key={day.date} aria-labelledby={`day-${day.date}`} data-tour={index === 0 ? TOUR_TARGET.workVisits : undefined} className="mb-6">
          <h2 id={`day-${day.date}`} className="mb-2 text-lg font-semibold">
            {dayTitle(day.date)} · {visitCount(day.visits.length)}
          </h2>
          <ul className="flex flex-col gap-2">
            {day.visits.map((visit) => (
              <VisitCard key={visit.id} slug={slug} visit={visit} zone={zone} />
            ))}
          </ul>
        </section>
      ))}
      {over.length > 0 && (
        <section aria-labelledby="over" className="mb-6">
          <h2 id="over" className="mb-2 text-lg font-semibold">
            {t("work.over")}
          </h2>
          <ul className="flex flex-col gap-2">
            {over.map((visit) => (
              <VisitCard key={visit.id} slug={slug} visit={visit} zone={zone} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
