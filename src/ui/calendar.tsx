"use client";

import { AlertTriangle } from "lucide-react";
import { memo, useMemo, type MouseEvent, type ReactNode } from "react";
import { closedHours, instantOf, lanesOf, minutesInDay, openHours, shownHours, STEP_MINUTES, timeOfMinutes, MINUTES_PER_HOUR, type BusinessHours } from "./calendar-layout";
import { cn } from "./cn";
import { t } from "./messages";

// Day view with a column per resource and week view with a row per resource. See docs/ui/components.md#calendar.

/** Height of 15 minutes in the day view, in rem. One hour is four of them. */
const STEP_REM = 1;

export interface CalendarResource {
  id: string;
  name: string;
  detail?: string | null;
}

export interface CalendarEvent {
  id: string;
  /** An event with several resources appears in each of their columns. */
  resourceIds: string[];
  startsAt: string;
  endsAt: string;
  /** The text a screen reader says for the event. It contains the words of `content`, so voice control finds it. */
  label: string;
  content: ReactNode;
  /** A held time looks lighter. */
  held?: boolean;
  /** Something is wrong with it, such as time off of its employee. */
  marked?: boolean;
}

export interface CalendarBlock {
  id: string;
  resourceId: string;
  startsAt: string;
  endsAt: string;
  label: string;
}

export interface CalendarProps {
  view: "day" | "week";
  /** The local dates shown: one for the day view, seven for the week view. */
  dates: string[];
  zone: string;
  hours: BusinessHours;
  resources: CalendarResource[];
  events: CalendarEvent[];
  /** Time when a resource is away, such as time off. */
  blocks: CalendarBlock[];
  caption: string;
  onOpen: (id: string) => void;
  /** Clicking a free time of the day view. */
  onFree?: (resourceId: string, startsAt: string) => void;
}

const weekdayFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
/** A date such as "Mon, Dec 14". */
export const dayLabel = (date: string) => weekdayFormat.format(new Date(`${date}T12:00:00Z`));

/** The text of an event: the whole label for screen readers, which also contains the words that are shown. */
function EventText({ event }: { event: CalendarEvent }) {
  return (
    <>
      <span className="sr-only">{event.label}</span>
      <span aria-hidden>
        {event.marked && <AlertTriangle size={14} className="float-right text-warning" />}
        {event.content}
      </span>
    </>
  );
}

const rem = (minutes: number) => `${(minutes / STEP_MINUTES) * STEP_REM}rem`;

function byResource<T extends { id: string }>(items: T[], resourceIds: (item: T) => string[]) {
  const map = new Map<string, T[]>();
  for (const item of items) for (const id of resourceIds(item)) map.set(id, [...(map.get(id) ?? []), item]);
  return map;
}

const DayColumn = memo(function DayColumn({
  resource,
  date,
  zone,
  range,
  closed,
  events,
  blocks,
  onOpen,
  onFree,
}: {
  resource: CalendarResource;
  date: string;
  zone: string;
  range: { from: number; to: number };
  closed: { from: number; to: number }[];
  events: CalendarEvent[];
  blocks: CalendarBlock[];
  onOpen: (id: string) => void;
  onFree?: (resourceId: string, startsAt: string) => void;
}) {
  const lanes = useMemo(() => lanesOf(events), [events]);
  const top = (instant: string) => Math.max(range.from, Math.min(range.to, minutesInDay(instant, date, zone))) - range.from;
  const free = (event: MouseEvent<HTMLDivElement>) => {
    if (!onFree || event.target !== event.currentTarget) return;
    const box = event.currentTarget.getBoundingClientRect();
    const minutes = range.from + Math.floor((((event.clientY - box.top) / box.height) * (range.to - range.from)) / STEP_MINUTES) * STEP_MINUTES;
    onFree(resource.id, instantOf(date, minutes, zone));
  };
  return (
    <div role="group" aria-label={resource.name} className="relative border-l border-border" style={{ height: rem(range.to - range.from) }} onClick={free}>
      {Array.from({ length: (range.to - range.from) / MINUTES_PER_HOUR }, (_, hour) => (
        <div key={hour} aria-hidden className="pointer-events-none absolute inset-x-0 border-t border-border" style={{ top: rem(hour * MINUTES_PER_HOUR) }} />
      ))}
      {closed.map((part) => (
        <div
          key={part.from}
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bg-surface-muted"
          style={{ top: rem(part.from - range.from), height: rem(part.to - part.from) }}
        />
      ))}
      {blocks.map((block) => {
        const from = top(block.startsAt);
        const to = top(block.endsAt);
        return to > from ? (
          <div
            key={block.id}
            className="pointer-events-none absolute inset-x-0 border-y border-warning bg-warning-soft px-1 text-sm text-warning"
            style={{ top: rem(from), height: rem(to - from) }}
          >
            {block.label}
          </div>
        ) : null;
      })}
      {events.map((event) => {
        const from = top(event.startsAt);
        const to = top(event.endsAt);
        const lane = lanes.get(event.id) ?? { lane: 0, lanes: 1 };
        return (
          <button
            key={event.id}
            type="button"
            onClick={() => onOpen(event.id)}
            className={cn(
              "absolute overflow-hidden rounded-control border bg-brand-soft px-1 text-left text-sm text-text hover:z-10 hover:shadow-overlay focus-visible:z-10",
              event.held ? "border-dashed border-border-input opacity-70" : "border-brand",
              event.marked && "border-2 border-warning",
            )}
            style={{ top: rem(from), height: rem(Math.max(STEP_MINUTES, to - from)), left: `${(lane.lane / lane.lanes) * 100}%`, width: `${100 / lane.lanes}%` }}
          >
            <EventText event={event} />
          </button>
        );
      })}
    </div>
  );
});

function DayGrid({ dates, zone, hours, resources, events, blocks, caption, onOpen, onFree }: CalendarProps) {
  const [date] = dates;
  const range = useMemo(() => shownHours(hours, dates, events, zone), [hours, dates, events, zone]);
  const closed = useMemo(() => closedHours(hours, date, range), [hours, date, range]);
  const eventsOf = useMemo(() => byResource(events, (event) => event.resourceIds), [events]);
  const blocksOf = useMemo(() => byResource(blocks, (block) => [block.resourceId]), [blocks]);
  const columns = `4rem repeat(${resources.length}, minmax(9rem, 1fr))`;
  return (
    <div role="region" aria-label={caption} className="max-h-screen overflow-auto rounded-card border border-border bg-surface">
      <div className="sticky top-0 z-20 grid border-b border-border bg-surface" style={{ gridTemplateColumns: columns }}>
        <div className="p-2 text-sm text-text-muted">{t("calendar.time")}</div>
        {resources.map((resource) => (
          <div key={resource.id} className="truncate border-l border-border p-2 font-semibold">
            {resource.name}
            {resource.detail && <span className="block truncate text-sm font-normal text-text-muted">{resource.detail}</span>}
          </div>
        ))}
      </div>
      <div className="grid" style={{ gridTemplateColumns: columns }}>
        <div aria-hidden className="relative" style={{ height: rem(range.to - range.from) }}>
          {Array.from({ length: (range.to - range.from) / MINUTES_PER_HOUR }, (_, hour) => (
            <span key={hour} className="absolute right-2 text-sm text-text-muted" style={{ top: rem(hour * MINUTES_PER_HOUR) }}>
              {timeOfMinutes(range.from + hour * MINUTES_PER_HOUR)}
            </span>
          ))}
        </div>
        {resources.map((resource) => (
          <DayColumn
            key={resource.id}
            resource={resource}
            date={date}
            zone={zone}
            range={range}
            closed={closed}
            events={eventsOf.get(resource.id) ?? NO_EVENTS}
            blocks={blocksOf.get(resource.id) ?? NO_BLOCKS}
            onOpen={onOpen}
            onFree={onFree}
          />
        ))}
      </div>
    </div>
  );
}

const NO_EVENTS: CalendarEvent[] = [];
const NO_BLOCKS: CalendarBlock[] = [];

function WeekGrid({ dates, zone, hours, resources, events, blocks, caption, onOpen }: CalendarProps) {
  const eventsOf = useMemo(() => byResource(events, (event) => event.resourceIds), [events]);
  const blocksOf = useMemo(() => byResource(blocks, (block) => [block.resourceId]), [blocks]);
  const onDate = (startsAt: string, endsAt: string, date: string) => minutesInDay(startsAt, date, zone) < minutesInDay(endsAt, date, zone);
  return (
    <div className="max-h-screen overflow-auto rounded-card border border-border bg-surface">
      <table className="w-full min-w-max border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 z-10 bg-surface">
          <tr>
            <th scope="col" className="p-2 text-left text-text-muted">
              {t("calendar.employee")}
            </th>
            {dates.map((date) => (
              <th key={date} scope="col" className="border-l border-border p-2 text-left">
                {dayLabel(date)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {resources.map((resource) => (
            <tr key={resource.id} className="border-t border-border">
              <th scope="row" className="sticky left-0 bg-surface p-2 text-left align-top font-semibold">
                {resource.name}
                {resource.detail && <span className="block font-normal text-text-muted">{resource.detail}</span>}
              </th>
              {dates.map((date) => {
                const closed = openHours(hours, date).length === 0;
                const away = (blocksOf.get(resource.id) ?? []).filter((block) => onDate(block.startsAt, block.endsAt, date));
                const visits = (eventsOf.get(resource.id) ?? []).filter((event) => onDate(event.startsAt, event.endsAt, date));
                return (
                  <td key={date} className={cn("w-40 border-l border-border p-1 align-top", closed && "bg-surface-muted")}>
                    {closed && visits.length === 0 && <span className="text-text-muted">{t("calendar.closed")}</span>}
                    {away.map((block) => (
                      <p key={block.id} className="mb-1 rounded-control bg-warning-soft px-1 text-warning">
                        {block.label}
                      </p>
                    ))}
                    <ul className="flex flex-col gap-1">
                      {visits.map((event) => (
                        <li key={event.id}>
                          <button
                            type="button"
                            onClick={() => onOpen(event.id)}
                            className={cn(
                              "w-full rounded-control border bg-brand-soft px-1 text-left",
                              event.held ? "border-dashed border-border-input opacity-70" : "border-brand",
                              event.marked && "border-2 border-warning",
                            )}
                          >
                            <EventText event={event} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The calendar of employees and their visits. */
export function Calendar(props: CalendarProps) {
  return props.view === "day" ? <DayGrid {...props} /> : <WeekGrid {...props} />;
}
