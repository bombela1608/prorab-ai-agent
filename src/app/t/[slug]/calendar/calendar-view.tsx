"use client";

import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { dateInZone } from "@/platform/time/zones";
import { addDays, type BusinessHours } from "@/ui/calendar-layout";
import { ScheduleChangedDocument, VisitRescheduleDocument } from "@/generated/graphql/staff";
import { Calendar, dayLabel, type CalendarBlock, type CalendarEvent, type CalendarMove } from "@/ui/calendar";
import { newKey, useRunChange } from "@/ui/data/client";
import { useLive } from "@/ui/data/live";
import { EmptyState } from "@/ui/empty-state";
import { FilterBar, searchFilter, useUrlFilters } from "@/ui/filter-bar";
import { hasMessage, t, type MessageKey } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { StatusBadge } from "@/ui/status-badge";
import { Tabs } from "@/ui/tabs";
import { useToast } from "@/ui/toast";
import { NewOrderButton } from "../orders/new-order-button";
import { newOrderHref } from "../orders/order-paths";
import { failureText } from "../orders/slot-picker";
import { calendarHref, EMPLOYEES_PER_PAGE, SEARCH_PARAM, type CalendarState } from "./calendar-paths";
import { canMove, conflictTexts, customerOf, sameOr, servicesOf, travelText, type TimeOffEntry, type Visit } from "./visit-model";
import { VisitPanel } from "./visit-panel";
import { TOUR_TARGET } from "@/app/demo/tour-targets";

/** Changes of others that come close together, such as the visits of one order, load the page once. */
const LIVE_RELOAD_MS = 200;

const FILTERS = [searchFilter(SEARCH_PARAM, t("calendar.searchLabel"), t("calendar.searchPlaceholder"))];
const DAYS_PER_WEEK = 7;

export interface CalendarViewProps {
  slug: string;
  state: CalendarState;
  today: string;
  dates: string[];
  zone: string;
  hours: BusinessHours;
  locations: { id: string; name: string }[];
  locationId: string | null;
  employees: { id: string; fullName: string; position: string | null }[];
  pages: number;
  /** All employees that match the search, on every page. */
  total: number;
  visits: Visit[];
  timeOff: TimeOffEntry[];
  can: { manage: boolean; report: boolean; newOrder: boolean; openOrder: boolean };
}

const noChange = () => () => {};
/** The time zone of the browser; null on the server, so the first render of both is the same. */
function useBrowserZone(): string | null {
  return useSyncExternalStore(
    noChange,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => null,
  );
}

/** The name of a kind of time off; a kind the MVP does not know shows as it is. */
export const kindText = (kind: string) => (hasMessage(`calendar.kind.${kind}`) ? t(`calendar.kind.${kind}` as MessageKey) : kind);
const statusText = (status: string) => t(`status.appointment.${status}` as MessageKey);
const clockFormats = new Map<string, Intl.DateTimeFormat>();
/** The time of day such as "09:30", in the zone. One formatter per zone: making them is slow, and a day has 200 visits. */
function timeOfDay(instant: string, zone: string): string {
  let format = clockFormats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    clockFormats.set(zone, format);
  }
  return format.format(new Date(instant));
}

/** Tailwind's `md`: from here on the calendar is a grid, below it a list per day. */
const WIDE_SCREEN = "(min-width: 48rem)";
const onWidthChange = (change: () => void) => {
  const query = window.matchMedia(WIDE_SCREEN);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};
/**
 * True on a wide screen, false on a narrow one, null on the server. The server sends both layouts, hidden by CSS; the
 * browser then draws only the one that fits, so 200 visits are not drawn twice.
 */
function useWide(): boolean | null {
  return useSyncExternalStore(
    onWidthChange,
    () => window.matchMedia(WIDE_SCREEN).matches,
    () => null,
  );
}

/** Remembers what `make` gives for each object, so the same object gives the same result again. */
function remembered<Key extends object, Value, Extra>(make: (key: Key, extra: Extra) => Value): (key: Key, extra: Extra) => Value {
  const made = new WeakMap<Key, Value>();
  return (key, extra) => {
    if (!made.has(key)) made.set(key, make(key, extra));
    return made.get(key)!;
  };
}

/**
 * Keeps the copy of a visit that the page already has when a reload brings the same version: every change raises the
 * version, so the same version is the same visit. Its event then stays, and its column does not draw again.
 */
class VisitPool {
  private known = new Map<string, Visit>();

  stable(visits: Visit[]): Visit[] {
    const next = new Map<string, Visit>();
    const result = visits.map((visit) => {
      const old = this.known.get(visit.id);
      const kept = old && old.version === visit.version ? old : visit;
      next.set(visit.id, kept);
      return kept;
    });
    this.known = next;
    return result;
  }
}

/** The newer of two copies of a visit: the one saved in the panel, or the one the page loaded again. */
const newer = (a: Visit, b: Visit | undefined) => (b && b.version > a.version ? b : a);

/** The employees after a drop: the one of the column is replaced by the one of the target, the others stay. */
export function movedAssignees(visit: Visit, move: CalendarMove, employees: { id: string; fullName: string }[]): Visit["assignees"] {
  const target = employees.find((employee) => employee.id === move.toResourceId) ?? visit.assignees.find((employee) => employee.id === move.toResourceId);
  const replaced = visit.assignees.map((employee) => (employee.id === move.fromResourceId && target ? { id: target.id, fullName: target.fullName } : employee));
  return replaced.filter((employee, index) => replaced.findIndex((other) => other.id === employee.id) === index);
}

export function CalendarView({ slug, state, today, dates, zone, hours, locations, locationId, employees, pages, total, visits: loaded, timeOff: loadedTimeOff, can }: CalendarViewProps) {
  // The same time off again keeps its copy, so a live reload does not make every event again (#161).
  const [keptTimeOff, setKeptTimeOff] = useState(loadedTimeOff);
  const timeOff = sameOr(keptTimeOff, loadedTimeOff);
  if (timeOff !== keptTimeOff) setKeptTimeOff(timeOff);
  const router = useRouter();
  const { view } = state;
  const filters = useUrlFilters(FILTERS);
  const browserZone = useBrowserZone();
  const wide = useWide();
  const run = useRunChange();
  const toast = useToast();
  // Visits as the panel saved them, each with the visits that were loaded then. A saved visit that the page does not
  // have shows only until the next load: after it, it has moved away or was cancelled, and a copy would be a ghost.
  const [savedWith, setSavedWith] = useState<Map<string, { visit: Visit; loaded: Visit[] }>>(() => new Map());
  const saved = useMemo(() => new Map([...savedWith].map(([id, entry]) => [id, entry.visit])), [savedWith]);
  const loadedNow = useRef(loaded);
  useEffect(() => {
    loadedNow.current = loaded;
  }, [loaded]);
  // Moves that are being saved show at their new place at once, and go back if refused.
  const [moving, setMoving] = useState<Map<string, Visit>>(() => new Map());
  const [openId, setOpenId] = useState<string | null>(null);

  // Changes of other people appear live: a message names a visit, and the page loads again (MVP-F7).
  const reloadTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(reloadTimer.current), []);
  const reloadSoon = useCallback(() => {
    window.clearTimeout(reloadTimer.current);
    reloadTimer.current = window.setTimeout(() => router.refresh(), LIVE_RELOAD_MS);
  }, [router]);
  const liveVariables = useMemo(() => ({ locationId }), [locationId]);
  useLive(ScheduleChangedDocument, liveVariables, reloadSoon, reloadSoon);

  const [pool] = useState(() => new VisitPool());
  const stable = useMemo(() => pool.stable(loaded), [pool, loaded]);
  const visits = useMemo(() => {
    const all = new Map(stable.map((visit) => [visit.id, newer(visit, saved.get(visit.id))]));
    for (const { visit, loaded: then } of savedWith.values()) if (!all.has(visit.id) && then === loaded) all.set(visit.id, visit);
    for (const visit of moving.values()) all.set(visit.id, visit);
    return [...all.values()].filter((visit) => visit.status !== "CANCELLED").sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }, [stable, saved, savedWith, loaded, moving]);
  const open = openId ? (visits.find((visit) => visit.id === openId) ?? saved.get(openId) ?? null) : null;

  // One event per copy of a visit, made once: a move or a reload changes only the events of the visits that changed,
  // so the other columns of the calendar do not draw again. A copy being moved is a new object, so it is "saving".
  const eventOf = useMemo(
    () =>
      remembered((visit: Visit, saving: boolean): CalendarEvent => {
        const conflicts = conflictTexts(visit, timeOff);
        const marked = conflicts.length > 0;
        const travel = travelText(visit);
        const time = `${timeOfDay(visit.startsAt, zone)}–${timeOfDay(visit.endsAt, zone)}`;
        const status = statusText(visit.status);
        const event: CalendarEvent = {
          id: visit.id,
          resourceIds: visit.assignees.map((employee) => employee.id),
          startsAt: visit.startsAt,
          endsAt: visit.endsAt,
          held: visit.status === "HELD",
          marked,
          name: customerOf(visit),
          movable: canMove(visit, can.manage),
          saving,
          label: [t("calendar.visitLabel", { time, customer: customerOf(visit), services: servicesOf(visit), status }), ...conflicts, travel].filter(Boolean).join(" · "),
          content: (
            <>
              <span className="block truncate font-medium">
                {view === "week" && `${timeOfDay(visit.startsAt, zone)} `}
                {customerOf(visit)}
              </span>
              <span className="block truncate">{servicesOf(visit)}</span>
              <span className="block truncate text-text-muted">{status}</span>
              {marked && <span className="block truncate font-medium text-warning">{conflicts.join(" · ")}</span>}
              {travel && <span className="block truncate text-text-muted">{travel}</span>}
            </>
          ),
        };
        return event;
      }),
    [timeOff, zone, view, can.manage],
  );
  const events = useMemo(() => visits.map((visit) => eventOf(visit, moving.get(visit.id) === visit)), [visits, eventOf, moving]);
  const blocks = useMemo<CalendarBlock[]>(
    () =>
      timeOff.map((entry) => ({
        id: entry.id,
        resourceId: entry.employee.id,
        startsAt: entry.startsAt,
        endsAt: entry.endsAt,
        label: t("calendar.timeOff", { kind: kindText(entry.kind) }),
      })),
    [timeOff],
  );
  const resources = useMemo(() => employees.map((employee) => ({ id: employee.id, name: employee.fullName, detail: employee.position })), [employees]);

  const href = (change: Partial<CalendarState>) => calendarHref(slug, { ...state, ...change }, today);
  const step = state.view === "week" ? DAYS_PER_WEEK : 1;
  const onFree = useCallback(
    (employeeId: string, startsAt: string) => {
      const target = can.newOrder ? newOrderHref(slug, { at: startsAt, employee: employeeId }) : null;
      if (target) router.push(target);
    },
    [can.newOrder, router, slug],
  );
  const changed = useCallback(
    (visit: Visit) => {
      setSavedWith((current) => new Map(current).set(visit.id, { visit, loaded: loadedNow.current }));
      router.refresh();
    },
    [router],
  );
  const onMove = useCallback(
    async (move: CalendarMove) => {
      const visit = visits.find((entry) => entry.id === move.id);
      if (!visit) return;
      const assignees = movedAssignees(visit, move, employees);
      setMoving((current) => new Map(current).set(visit.id, { ...visit, startsAt: move.startsAt, endsAt: move.endsAt, assignees }));
      const outcome = await run(
        VisitRescheduleDocument,
        { id: visit.id, startsAt: move.startsAt, endsAt: move.endsAt, employeeIds: assignees.map((employee) => employee.id), version: visit.version },
        "appointmentReschedule",
        newKey(),
      );
      setMoving((current) => {
        const next = new Map(current);
        next.delete(visit.id);
        return next;
      });
      if (outcome.kind === "ok") changed(outcome.value as Visit);
      else toast({ tone: "danger", message: t("calendar.moveRefused", { reason: failureText(outcome) }) });
    },
    [visits, employees, run, changed, toast],
  );
  const first = (state.page - 1) * EMPLOYEES_PER_PAGE;
  const title = state.view === "week" ? t("calendar.week", { date: dayLabel(dates[0]) }) : t("calendar.grid", { date: dayLabel(dates[0]) });

  return (
    <>
      <PageHeader title={t("calendar.title")} actions={<NewOrderButton />} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link
          href={href({ day: addDays(state.day, -step) })}
          aria-label={state.view === "week" ? t("calendar.previousWeek") : t("calendar.previousDay")}
          className="inline-flex min-h-control items-center rounded-control border border-border-input bg-surface px-2"
        >
          <ChevronLeft aria-hidden size={18} />
        </Link>
        <Link href={href({ day: today })} className="inline-flex min-h-control items-center rounded-control border border-border-input bg-surface px-3 font-medium">
          {t("calendar.today")}
        </Link>
        <Link
          href={href({ day: addDays(state.day, step) })}
          aria-label={state.view === "week" ? t("calendar.nextWeek") : t("calendar.nextDay")}
          className="inline-flex min-h-control items-center rounded-control border border-border-input bg-surface px-2"
        >
          <ChevronRight aria-hidden size={18} />
        </Link>
        <h2 className="text-lg font-semibold">{state.view === "week" ? `${dayLabel(dates[0])} – ${dayLabel(dates.at(-1)!)}` : dayLabel(state.day)}</h2>
        {locations.length > 1 && (
          <nav aria-label={t("calendar.location")} className="flex flex-wrap gap-1">
            {locations.map((location) => (
              <Link
                key={location.id}
                href={href({ location: location.id, page: 1 })}
                aria-current={location.id === locationId ? "page" : undefined}
                className="rounded-control px-2 py-1 aria-[current=page]:bg-brand-soft aria-[current=page]:font-semibold"
              >
                {location.name}
              </Link>
            ))}
          </nav>
        )}
      </div>
      <Tabs
        label={t("calendar.views")}
        value={state.view}
        items={[
          { key: "day", label: t("calendar.dayView"), href: href({ view: "day" }) },
          { key: "week", label: t("calendar.weekView"), href: href({ view: "week" }) },
        ]}
      />
      <FilterBar state={filters} />
      {browserZone && browserZone !== zone && <p className="mb-2 text-sm text-text-muted">{t("calendar.zoneNote", { zone })}</p>}
      {employees.length === 0 ? (
        <EmptyState icon={<CalendarDays size={32} />} title={t("calendar.noEmployees")} description={t("calendar.noEmployeesHint")} />
      ) : (
        <div data-tour={TOUR_TARGET.calendar}>
          {wide !== false && (
            <div className="hidden md:block">
              <Calendar
                view={state.view}
                dates={dates}
                zone={zone}
                hours={hours}
                resources={resources}
                events={events}
                blocks={blocks}
                caption={title}
                onOpen={setOpenId}
                onFree={can.newOrder ? onFree : undefined}
                onMove={can.manage ? onMove : undefined}
              />
            </div>
          )}
          {wide !== true && <PhoneList dates={dates} zone={zone} visits={visits} timeOff={timeOff} employees={employees} onOpen={setOpenId} />}
          {pages > 1 && (
            <nav aria-label={t("calendar.employees")} className="mt-4 flex items-center gap-2">
              {state.page > 1 && (
                <Link href={href({ page: state.page - 1 })} className="rounded-control border border-border-input bg-surface px-3 py-1">
                  {t("calendar.previousEmployees")}
                </Link>
              )}
              <span className="text-text-muted">{t("calendar.employeesShown", { from: first + 1, to: first + employees.length, total })}</span>
              {state.page < pages && (
                <Link href={href({ page: state.page + 1 })} className="rounded-control border border-border-input bg-surface px-3 py-1">
                  {t("calendar.nextEmployees")}
                </Link>
              )}
            </nav>
          )}
        </div>
      )}
      {open && <VisitPanel slug={slug} visit={open} zone={zone} timeOff={timeOff} employees={employees} can={can} onClose={() => setOpenId(null)} onChanged={changed} />}
    </>
  );
}

/** On phones: a list per day, without dragging. A visit is moved in its panel. */
function PhoneList({
  dates,
  zone,
  visits,
  timeOff,
  employees,
  onOpen,
}: {
  dates: string[];
  zone: string;
  visits: Visit[];
  timeOff: TimeOffEntry[];
  employees: { id: string; fullName: string }[];
  onOpen: (id: string) => void;
}) {
  const nameOf = new Map(employees.map((employee) => [employee.id, employee.fullName]));
  return (
    <div className="flex flex-col gap-4 md:hidden">
      {dates.map((date) => {
        const ofDate = visits.filter((visit) => dateInZone(new Date(visit.startsAt), zone) === date);
        // Time off ends at the start of its last day plus one, so the last moment before the end names its last day.
        const away = timeOff.filter((entry) => dateInZone(new Date(entry.startsAt), zone) <= date && date <= dateInZone(new Date(Date.parse(entry.endsAt) - 1), zone));
        return (
          <section key={date} aria-label={dayLabel(date)}>
            {dates.length > 1 && <h3 className="mb-2 font-semibold">{dayLabel(date)}</h3>}
            <ul className="flex flex-col gap-2">
              {ofDate.map((visit) => (
                <li key={visit.id}>
                  <button
                    type="button"
                    onClick={() => onOpen(visit.id)}
                    className={`w-full rounded-card border bg-surface p-3 text-left ${visit.status === "HELD" ? "border-dashed border-border-input opacity-70" : "border-border"}`}
                  >
                    <span className="block font-medium">
                      {timeOfDay(visit.startsAt, zone)}–{timeOfDay(visit.endsAt, zone)} · {customerOf(visit)}
                    </span>
                    <span className="block text-sm text-text-muted">
                      {[servicesOf(visit), visit.assignees.map((employee) => employee.fullName).join(", ")].filter(Boolean).join(" · ")}
                    </span>
                    <StatusBadge machine="appointment" state={visit.status} className="mt-1" />
                    <VisitNotes visit={visit} timeOff={timeOff} />
                  </button>
                </li>
              ))}
              {away.map((entry) => (
                <li key={entry.id} className="rounded-card bg-warning-soft p-3 text-warning">
                  {nameOf.get(entry.employee.id)} · {t("calendar.timeOff", { kind: kindText(entry.kind) })}
                </li>
              ))}
              {ofDate.length === 0 && away.length === 0 && <li className="text-text-muted">{t("calendar.noVisits")}</li>}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Why a visit no longer fits and its travel after, under the visit in the list of a phone. */
function VisitNotes({ visit, timeOff }: { visit: Visit; timeOff: TimeOffEntry[] }) {
  const conflicts = conflictTexts(visit, timeOff);
  const travel = travelText(visit);
  return (
    <>
      {conflicts.length > 0 && <span className="mt-1 block text-sm font-medium text-warning">{conflicts.join(" · ")}</span>}
      {travel && <span className="block text-sm text-text-muted">{travel}</span>}
    </>
  );
}
