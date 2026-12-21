import Link from "next/link";
import type { TodayQuery } from "@/generated/graphql/staff";
import { shownHours, timeOfMinutes, MINUTES_PER_HOUR, type BusinessHours } from "@/ui/calendar-layout";
import { hasMessage, t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { recordHref } from "./record-links";
import { barPlace, crewLanes, SHORTEST_BAR_SHARE, visitTime } from "./today-model";

// The view By crew of the Today block (PILOT-F7.D14, #524): one lane per employee with a visit today, and "No one yet".
// At 1280 px each visit is a bar on the time line of the day, from the earliest opening to the latest closing of the
// visits' locations, widened to every visit; overlapping visits of one employee stand in rows next to each other. On a
// phone each lane lists its visits as rows, so nothing scrolls sideways. Each bar and row opens the visit.

type Visit = TodayQuery["appointments"]["nodes"][number];

/** The height of one row of a lane at 1280 px: a touch target. */
const ROW_PX = 44;
/** An hour mark on the time line every this many hours. */
const MARK_EVERY_HOURS = 2;

const serviceOf = (visit: Visit) => visit.order?.lines.map((line) => line.catalogItem?.name ?? line.description).join(", ") || t("start.nobody");
const customerOf = (visit: Visit) => visit.order?.customer.displayName ?? t("start.nobody");
const statusWord = (status: string) => {
  const key = `status.appointment.${status}`;
  return hasMessage(key) ? t(key) : status;
};

/** The hours of the line: those of each location of the visits, together. */
function lineOf(visits: Visit[], date: string, zone: string): { from: number; to: number } {
  const locations = new Map(visits.map((visit) => [visit.location.id, visit.location.businessHours as BusinessHours]));
  const ranges = [...locations.values()].map((hours) => shownHours(hours, [date], visits, zone));
  return { from: Math.min(...ranges.map((range) => range.from)), to: Math.max(...ranges.map((range) => range.to)) };
}

export function CrewLanes({ visits, date, zone, slug }: { visits: Visit[]; date: string; zone: string; slug: string }) {
  const line = lineOf(visits, date, zone);
  const shortest = (line.to - line.from) * SHORTEST_BAR_SHARE;
  const lanes = crewLanes(visits, shortest);
  const marks: number[] = [];
  for (let minutes = line.from; minutes <= line.to; minutes += MARK_EVERY_HOURS * MINUTES_PER_HOUR) marks.push(minutes);
  const href = (visit: Visit) => recordHref(slug, { type: "APPOINTMENT", id: visit.id })!;
  // The whole text of a bar, which also names its link: cut at the end of a short bar, whole in its tooltip.
  const label = (visit: Visit) => [visitTime(visit, date, zone), customerOf(visit), serviceOf(visit), statusWord(visit.status)].join(" · ");

  return (
    <div className="flex flex-col gap-3 p-4">
      <div aria-hidden className="relative ml-36 hidden h-5 lg:block">
        {marks.map((minutes) => (
          <span key={minutes} className="absolute -translate-x-1/2 text-xs text-text-muted" style={{ left: `${((minutes - line.from) / (line.to - line.from)) * 100}%` }}>
            {timeOfMinutes(minutes)}
          </span>
        ))}
      </div>
      <ul aria-label={t("start.crew.lanes")} className="flex flex-col gap-3">
        {lanes.map((lane) => {
          const name = lane.employee?.fullName ?? t("start.crew.noOne");
          return (
            <li key={lane.employee?.id ?? "none"} className="flex flex-col gap-2 lg:flex-row lg:items-start lg:gap-0">
              <h3 className="text-sm font-semibold text-text lg:w-36 lg:shrink-0 lg:pt-3 lg:pr-2 lg:truncate">{name}</h3>
              {/* 1280 px: bars on the time line. */}
              <ul aria-label={name} className="relative hidden flex-1 rounded-control bg-surface-muted lg:block" style={{ height: lane.rows * ROW_PX }}>
                {lane.visits.map(({ visit, row }) => {
                  const place = barPlace(visit, date, zone, line, shortest);
                  return (
                    <li key={visit.id} className="absolute p-0.5" style={{ left: `${place.left}%`, width: `${place.width}%`, top: row * ROW_PX, height: ROW_PX }}>
                      <Link
                        href={href(visit)}
                        title={label(visit)}
                        className="flex h-full items-center overflow-hidden rounded-control border border-brand bg-brand-soft px-2 text-xs whitespace-nowrap text-text hover:bg-surface"
                      >
                        <span className="truncate">{label(visit)}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
              {/* Phone: the visits of the lane as rows. */}
              <ul aria-label={name} className="flex flex-col divide-y divide-border rounded-control border border-border lg:hidden">
                {lane.visits.map(({ visit }) => (
                  <li key={visit.id}>
                    <Link href={href(visit)} className="flex min-h-control-touch flex-wrap items-center justify-between gap-2 px-3 py-2 hover:bg-surface-muted">
                      <span className="flex min-w-0 flex-col">
                        <span className="text-sm font-medium text-text">
                          {visitTime(visit, date, zone)} · {customerOf(visit)}
                        </span>
                        <span className="text-sm text-text-muted">{serviceOf(visit)}</span>
                      </span>
                      <StatusBadge machine="appointment" state={visit.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
