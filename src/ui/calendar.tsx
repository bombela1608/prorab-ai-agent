"use client";

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Active,
  type Announcements,
  type DragEndEvent,
  type Over,
  type Translate,
} from "@dnd-kit/core";
import { AlertTriangle } from "lucide-react";
import { createContext, memo, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { dateInZone } from "@/platform/time/zones";
import { arrowMoves, CLICK_AFTER_DRAG_MS, DRAG_DISTANCE_PX, KEYBOARD_CODES, KEYBOARD_SCROLL, landing, landingTimes, lastByKey, samePlace, snapToSteps, STEP_REM, stepPixels } from "./calendar-drag";
import { closedHours, instantOf, lanesOf, minutesInDay, openHours, shownHours, STEP_MINUTES, timeOfMinutes, MINUTES_PER_HOUR, type BusinessHours } from "./calendar-layout";
import { cn } from "./cn";
import { useReadOnlyReason } from "./data/shell";
import { t } from "./messages";
import { useToast } from "./toast";

/**
 * The least width of the week table: an employee column and seven days of about 100 px, which still show a time and a
 * name. It fits the card from a 1280 px screen; below that the card scrolls (#275).
 */
const WEEK_MIN_WIDTH = "56rem";

// Day view with a column per resource and week view with a row per resource, where events are dragged with the
// pointer or the keyboard. See docs/ui/components.md#calendar.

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
  /** A short name for messages while dragging, such as the customer. */
  name: string;
  content: ReactNode;
  /** A held time looks lighter. */
  held?: boolean;
  /** Something is wrong with it, such as time off of its employee. */
  marked?: boolean;
  /** It can be dragged. */
  movable?: boolean;
  /** A move is being saved. */
  saving?: boolean;
}

export interface CalendarBlock {
  id: string;
  resourceId: string;
  startsAt: string;
  endsAt: string;
  label: string;
}

/** A dropped event: from the column of one resource to a time and resource. The other resources stay. */
export interface CalendarMove {
  id: string;
  fromResourceId: string;
  toResourceId: string;
  startsAt: string;
  endsAt: string;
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
  /** Dropping a movable event somewhere else. */
  onMove?: (move: CalendarMove) => void;
}

const weekdayFormats = new Map<string, Intl.DateTimeFormat>();
/** A date such as "Mon, Dec 14". The locale is a parameter, as in the formats of ./format. */
export function dayLabel(date: string, locale = "en-US"): string {
  let format = weekdayFormats.get(locale);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
    weekdayFormats.set(locale, format);
  }
  return format.format(new Date(`${date}T12:00:00Z`));
}

const rem = (minutes: number) => `${(minutes / STEP_MINUTES) * STEP_REM}rem`;
const clockOf = (instant: string, zone: string) => timeOfMinutes(minutesInDay(instant, dateInZone(new Date(instant), zone), zone));

interface DragKey {
  eventId: string;
  resourceId: string;
  /** The date of the column or cell the event was picked up from. */
  date: string;
}
interface Spot {
  resourceId: string;
  date: string;
}

/**
 * Where the dragged event would land, as a text. Only the dragged event listens to it, so a move of the pointer draws
 * one event again, not all of them.
 */
class PreviewStore {
  private current: { key: string; text: string } | null = null;
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  textOf(key: string): string | null {
    return this.current?.key === key ? this.current.text : null;
  }

  set(next: { key: string; text: string } | null) {
    if (next?.key === this.current?.key && next?.text === this.current?.text) return;
    this.current = next;
    for (const listener of this.listeners) listener();
  }
}

/** Shared with the events: where the dragged one would land, and whether a click belongs to a drag rather than opens. */
const DragState = createContext<{ preview: PreviewStore; justDropped: () => boolean; dragging: () => boolean }>({
  preview: new PreviewStore(),
  justDropped: () => false,
  dragging: () => false,
});

/**
 * The current drag: its distance, and the steps of time made with the keyboard. When the page scrolls instead of the
 * visit, the distance leaves the scroll out, so keyboard drags count their steps. The height of a step is measured
 * once per drag, not on every move of the pointer.
 */
class DragTracker {
  private delta: Translate = { x: 0, y: 0 };
  private keySteps: number | null = null;
  private stepPx: number | null = null;
  active = false;

  start() {
    this.delta = { x: 0, y: 0 };
    this.keySteps = null;
    this.stepPx = stepPixels();
    this.active = true;
  }

  stop() {
    this.active = false;
  }

  /** The height of one step in pixels. */
  step(): number {
    this.stepPx ??= stepPixels();
    return this.stepPx;
  }

  moved(delta: Translate) {
    this.delta = delta;
  }

  addSteps(steps: number) {
    this.keySteps = (this.keySteps ?? 0) + steps;
  }

  /** Steps of time of the drag: those of the keyboard, else the distance in whole steps. */
  steps(): number {
    return this.keySteps ?? Math.round(this.delta.y / this.step());
  }
}

const keyOf = (...parts: string[]) => parts.join("|");

/** The text of an event: the whole label for screen readers, which also contains the words that are shown. */
const EventText = memo(function EventText({ event, preview }: { event: CalendarEvent; preview: string | null }) {
  return (
    <>
      <span className="sr-only">{event.label}</span>
      <span aria-hidden>
        {event.marked && <AlertTriangle size={14} className="float-right text-warning" />}
        {preview && <span className="block font-semibold text-brand">{preview}</span>}
        {event.saving && <span className="block text-text-muted">{t("calendar.drag.saving")}</span>}
        {event.content}
      </span>
    </>
  );
});

/**
 * The place where a dragged event can land, over a whole column. It is its own small part, so starting a drag draws
 * these again, not the columns with all their events.
 */
function DropZone({ id, spot }: { id: string; spot: Spot }) {
  const { setNodeRef, isOver } = useDroppable({ id, data: spot });
  return <div ref={setNodeRef} aria-hidden className={cn("pointer-events-none absolute inset-0", isOver && "bg-brand-soft/40")} />;
}

/** An event in a column or cell. A movable one is dragged with the pointer, or with Space and the arrows. */
const EventButton = memo(function EventButton({
  event,
  resourceId,
  date,
  className,
  style,
  onOpen,
}: {
  event: CalendarEvent;
  resourceId: string;
  date: string;
  className: string;
  style?: CSSProperties;
  onOpen: (id: string) => void;
}) {
  const state = useContext(DragState);
  const key = keyOf(event.id, resourceId, date);
  const preview = useSyncExternalStore(
    state.preview.subscribe,
    () => state.preview.textOf(key),
    () => null,
  );
  const movable = Boolean(event.movable) && !event.saving;
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: key, data: { eventId: event.id, resourceId, date } satisfies DragKey, disabled: !movable });
  // The draggable attributes say "draggable" instead of "button"; an event that cannot move stays a plain button.
  const dragAttributes = movable ? { "aria-roledescription": attributes["aria-roledescription"], "aria-describedby": attributes["aria-describedby"] } : {};
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...dragAttributes}
      {...(movable ? listeners : {})}
      // Space picks the event up; some browsers (Firefox) still click when it is let go, so a click during a drag is no wish to open it.
      onClick={() => !state.dragging() && !state.justDropped() && onOpen(event.id)}
      className={cn(
        className,
        "rounded-control border bg-brand-soft py-0.5 pr-1.5 pl-2.5 text-left text-text shadow-card transition-shadow duration-[var(--motion-fast)]",
        // A plain visit has a brand bar at its left edge, as the current item of the menu. The bar is drawn inside the
        // border, not as a wider border: a wider left border broke the keyboard moves of the day view. A held or marked
        // visit keeps its own border without the bar.
        event.held ? "border-dashed border-border-input opacity-70" : "border-brand/40",
        !event.held && !event.marked && "before:absolute before:inset-y-0 before:left-0 before:w-1 before:rounded-l-control before:bg-brand before:content-['']",
        event.marked && "border-2 border-warning",
        movable && "cursor-grab touch-none",
        isDragging && "z-30 cursor-grabbing shadow-overlay",
        event.saving && "opacity-70",
      )}
      style={{ ...style, transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined }}
    >
      <EventText event={event} preview={isDragging ? preview : null} />
    </button>
  );
});

function byResource<T extends { id: string }>(items: T[], resourceIds: (item: T) => string[]) {
  const map = new Map<string, T[]>();
  for (const item of items) {
    for (const id of resourceIds(item)) {
      const list = map.get(id);
      if (list) list.push(item);
      else map.set(id, [item]);
    }
  }
  return map;
}

type DayColumnProps = {
  resource: CalendarResource;
  date: string;
  zone: string;
  range: { from: number; to: number };
  closed: { from: number; to: number }[];
  events: CalendarEvent[];
  blocks: CalendarBlock[];
  onOpen: (id: string) => void;
  onFree?: (resourceId: string, startsAt: string) => void;
};

const sameItems = <T,>(a: T[], b: T[]) => a.length === b.length && a.every((item, index) => item === b[index]);
const sameSpans = (a: { from: number; to: number }[], b: { from: number; to: number }[]) =>
  a.length === b.length && a.every((span, index) => span.from === b[index].from && span.to === b[index].to);

/** A column draws again only when its own events, blocks or hours change, so a move redraws one or two columns of twenty. */
function sameColumn(a: DayColumnProps, b: DayColumnProps): boolean {
  return (
    a.resource === b.resource &&
    a.date === b.date &&
    a.zone === b.zone &&
    a.onOpen === b.onOpen &&
    a.onFree === b.onFree &&
    a.range.from === b.range.from &&
    a.range.to === b.range.to &&
    sameSpans(a.closed, b.closed) &&
    sameItems(a.events, b.events) &&
    sameItems(a.blocks, b.blocks)
  );
}

const DayColumn = memo(function DayColumn({ resource, date, zone, range, closed, events, blocks, onOpen, onFree }: DayColumnProps) {
  const lanes = useMemo(() => lanesOf(events), [events]);
  const { justDropped } = useContext(DragState);
  const top = (instant: string) => Math.max(range.from, Math.min(range.to, minutesInDay(instant, date, zone))) - range.from;
  const free = (event: MouseEvent<HTMLDivElement>) => {
    // Letting go of a visit beside it, also after Escape, is the end of a drag, not a click on a free time.
    if (!onFree || event.target !== event.currentTarget || justDropped()) return;
    const box = event.currentTarget.getBoundingClientRect();
    const minutes = range.from + Math.floor((((event.clientY - box.top) / box.height) * (range.to - range.from)) / STEP_MINUTES) * STEP_MINUTES;
    onFree(resource.id, instantOf(date, minutes, zone));
  };
  return (
    <div role="group" aria-label={resource.name} className="relative border-l border-border" style={{ height: rem(range.to - range.from) }} onClick={free}>
      <DropZone id={resource.id} spot={{ resourceId: resource.id, date }} />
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
          <EventButton
            key={event.id}
            event={event}
            resourceId={resource.id}
            date={date}
            onOpen={onOpen}
            className="absolute overflow-hidden text-sm hover:z-10 hover:shadow-overlay focus-visible:z-10"
            style={{ top: rem(from), height: rem(Math.max(STEP_MINUTES, to - from)), left: `${(lane.lane / lane.lanes) * 100}%`, width: `${100 / lane.lanes}%` }}
          />
        );
      })}
    </div>
  );
}, sameColumn);

const NO_EVENTS: CalendarEvent[] = [];
const NO_BLOCKS: CalendarBlock[] = [];

function DayGrid({ dates, zone, hours, resources, events, blocks, caption, onOpen, onFree }: CalendarProps) {
  const [date] = dates;
  const range = useMemo(() => shownHours(hours, dates, events, zone), [hours, dates, events, zone]);
  const closed = useMemo(() => closedHours(hours, date, range), [hours, date, range]);
  const eventsOf = useMemo(() => byResource(events, (event) => event.resourceIds), [events]);
  const blocksOf = useMemo(() => byResource(blocks, (block) => [block.resourceId]), [blocks]);
  const columns = `4rem repeat(${resources.length}, minmax(9rem, 1fr))`;
  return (
    <div role="region" aria-label={caption} className="max-h-screen overflow-auto rounded-card border border-border bg-surface shadow-card">
      <div className="sticky top-0 z-20 grid border-b border-border bg-surface-muted" style={{ gridTemplateColumns: columns }}>
        <div className="p-3 text-sm font-bold text-text-muted">{t("calendar.time")}</div>
        {resources.map((resource) => (
          <div key={resource.id} className="truncate border-l border-border p-3 font-bold tracking-heading">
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

function WeekCell({
  resource,
  date,
  closed,
  away,
  visits,
  onOpen,
}: {
  resource: CalendarResource;
  date: string;
  closed: boolean;
  away: CalendarBlock[];
  visits: CalendarEvent[];
  onOpen: (id: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: keyOf(resource.id, date), data: { resourceId: resource.id, date } satisfies Spot });
  return (
    <td ref={setNodeRef} className={cn("border-l border-border p-1 align-top", closed && "bg-surface-muted", isOver && "bg-brand-soft")}>
      {closed && visits.length === 0 && <span className="text-text-muted">{t("calendar.closed")}</span>}
      {away.map((block) => (
        <p key={block.id} className="mb-1 rounded-control bg-warning-soft px-2 font-semibold text-warning">
          {block.label}
        </p>
      ))}
      <ul className="flex flex-col gap-1">
        {visits.map((event) => (
          <li key={event.id}>
            <EventButton event={event} resourceId={resource.id} date={date} onOpen={onOpen} className="relative w-full" />
          </li>
        ))}
      </ul>
    </td>
  );
}

/** True while a box has more content to its right than it shows, so a fade can say that it scrolls. */
function useMoreToTheRight() {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => setMore(box.scrollLeft + box.clientWidth < box.scrollWidth - 1);
    measure();
    box.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    return () => {
      box.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, []);
  return { ref, more };
}

function WeekGrid({ dates, zone, hours, resources, events, blocks, caption, onOpen }: CalendarProps) {
  const eventsOf = useMemo(() => byResource(events, (event) => event.resourceIds), [events]);
  const blocksOf = useMemo(() => byResource(blocks, (block) => [block.resourceId]), [blocks]);
  const onDate = (startsAt: string, endsAt: string, date: string) => minutesInDay(startsAt, date, zone) < minutesInDay(endsAt, date, zone);
  const { ref, more } = useMoreToTheRight();
  // The seven days share the width of the card (#275), so a week fits from a 1280 px screen. Below its least width the
  // card scrolls sideways, and a fade at its right edge shows that more days are there.
  return (
    <div className="relative">
      <div ref={ref} className="max-h-screen overflow-auto rounded-card border border-border bg-surface shadow-card">
        <table className="w-full min-w-[var(--week-min-width)] table-fixed border-collapse text-sm" style={{ "--week-min-width": WEEK_MIN_WIDTH } as CSSProperties}>
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 z-10 bg-surface-muted">
          <tr>
            <th scope="col" className="w-36 p-3 text-left font-bold text-text-muted">
              {t("calendar.employee")}
            </th>
            {dates.map((date) => (
              <th key={date} scope="col" className="truncate border-l border-border p-3 text-left font-bold">
                {dayLabel(date)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {resources.map((resource) => (
            <tr key={resource.id} className="border-t border-border">
              <th scope="row" className="sticky left-0 z-10 bg-surface p-3 text-left align-top font-bold">
                {resource.name}
                {resource.detail && <span className="block font-normal text-text-muted">{resource.detail}</span>}
              </th>
              {dates.map((date) => (
                <WeekCell
                  key={date}
                  resource={resource}
                  date={date}
                  closed={openHours(hours, date).length === 0}
                  away={(blocksOf.get(resource.id) ?? []).filter((block) => onDate(block.startsAt, block.endsAt, date))}
                  visits={(eventsOf.get(resource.id) ?? []).filter((event) => onDate(event.startsAt, event.endsAt, date))}
                  onOpen={onOpen}
                />
              ))}
            </tr>
          ))}
        </tbody>
        </table>
      </div>
      {more && <div aria-hidden data-scroll-hint className="pointer-events-none absolute inset-y-0 right-0 w-8 rounded-r-card bg-gradient-to-l from-surface to-transparent" />}
    </div>
  );
}

/**
 * The calendar of employees and their visits. In a read-only company or the demo, a dragged visit shows the reason and
 * goes back to its place when dropped; a toast says why.
 */
export function Calendar(props: CalendarProps) {
  const { view, zone, events, resources, onMove } = props;
  const readOnly = useReadOnlyReason();
  const toast = useToast();
  // The ids dnd-kit gives its descriptions must be the same on the server and in the browser.
  const id = useId();
  const dropped = useRef(0);
  const [drag] = useState(() => new DragTracker());
  const [preview] = useState(() => new PreviewStore());
  const step = useCallback(() => drag.step(), [drag]);
  const coordinateGetter = useMemo(() => arrowMoves(view, step, (steps) => drag.addSteps(steps)), [view, step, drag]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: DRAG_DISTANCE_PX } }),
    useSensor(KeyboardSensor, { keyboardCodes: KEYBOARD_CODES, coordinateGetter, scrollBehavior: KEYBOARD_SCROLL }),
  );
  const modifiers = useMemo(() => (view === "day" ? [snapToSteps(step)] : []), [view, step]);
  const eventById = useMemo(() => new Map(events.map((event) => [event.id, event])), [events]);
  const nameOf = useMemo(() => new Map(resources.map((resource) => [resource.id, resource.name])), [resources]);

  /** Where a dragged event lands: the same local time moved by whole steps, in the column or cell under it. */
  const landingOf = useCallback(
    (active: Active, over: Over | null): CalendarMove | null => {
      const key = active.data.current as DragKey | undefined;
      const event = key && eventById.get(key.eventId);
      if (!key || !event) return null;
      const spot = (over?.data.current as Spot | undefined) ?? { resourceId: key.resourceId, date: key.date };
      const { startsAt, endsAt } = landingTimes(event, key.date, spot.date, view === "week" ? 0 : drag.steps(), zone);
      return { id: event.id, fromResourceId: key.resourceId, toResourceId: spot.resourceId, startsAt, endsAt };
    },
    [eventById, view, zone, drag],
  );
  const describe = useCallback(
    (move: CalendarMove) => ({
      name: eventById.get(move.id)?.name ?? "",
      time: `${view === "week" ? `${dayLabel(dateInZone(new Date(move.startsAt), zone))}, ` : ""}${clockOf(move.startsAt, zone)}`,
      resource: nameOf.get(move.toResourceId) ?? "",
    }),
    [eventById, nameOf, view, zone],
  );

  /** The landing of one move and its text, computed once for onDragMove and the announcements together. */
  const landed = useMemo(
    () =>
      lastByKey(
        (active: Active, over: Over | null) => `${active.id}|${over?.id ?? ""}|${view === "week" ? 0 : drag.steps()}`,
        (active: Active, over: Over | null) => {
          const move = landingOf(active, over);
          return move ? { move, text: describe(move) } : null;
        },
      ),
    [landingOf, describe, view, drag],
  );

  const announcements = useMemo<Announcements>(() => {
    const said = (active: Active, over: Over | null, message: "calendar.drag.moving" | "calendar.drag.dropped" | "calendar.drag.cancelled") => {
      const result = landed(active, over);
      return result ? t(message, result.text) : undefined;
    };
    return {
      onDragStart: ({ active }) => t("calendar.drag.picked", { name: eventById.get((active.data.current as DragKey).eventId)?.name ?? "" }),
      onDragMove: ({ active, over }) => said(active, over, "calendar.drag.moving"),
      onDragOver: ({ active, over }) => said(active, over, "calendar.drag.moving"),
      onDragEnd: ({ active, over }) => readOnly ?? said(active, over, "calendar.drag.dropped"),
      onDragCancel: ({ active, over }) => said(active, over, "calendar.drag.cancelled"),
    };
  }, [eventById, landed, readOnly]);

  const end = useCallback(
    ({ active, over, delta }: DragEndEvent) => {
      preview.set(null);
      dropped.current = Date.now();
      drag.stop();
      drag.moved(delta);
      const move = landingOf(active, over);
      const event = move && eventById.get(move.id);
      if (!move || !event || samePlace(move, event)) return;
      if (readOnly) return toast({ tone: "warning", message: readOnly });
      onMove?.(move);
    },
    [eventById, landingOf, onMove, drag, preview, readOnly, toast],
  );
  const justDropped = useCallback(() => Date.now() - dropped.current < CLICK_AFTER_DRAG_MS, []);
  const dragging = useCallback(() => drag.active, [drag]);
  const state = useMemo(() => ({ preview, justDropped, dragging }), [preview, justDropped, dragging]);

  return (
    <DragState.Provider value={state}>
      <DndContext
        id={id}
        sensors={sensors}
        modifiers={modifiers}
        collisionDetection={landing}
        accessibility={{ announcements, screenReaderInstructions: { draggable: t("calendar.drag.instructions") } }}
        onDragStart={() => drag.start()}
        onDragMove={({ active, over, delta }) => {
          drag.moved(delta);
          const result = landed(active, over);
          if (!result) return preview.set(null);
          const { time, resource } = result.text;
          preview.set({ key: String(active.id), text: readOnly ?? t("calendar.drag.preview", { time, resource }) });
        }}
        onDragEnd={end}
        onDragCancel={() => {
          drag.stop();
          preview.set(null);
          dropped.current = Date.now();
        }}
      >
        {view === "day" ? <DayGrid {...props} /> : <WeekGrid {...props} />}
      </DndContext>
    </DragState.Provider>
  );
}
