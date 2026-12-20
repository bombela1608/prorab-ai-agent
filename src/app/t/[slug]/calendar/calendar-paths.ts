import type { AppointmentStatus } from "@/generated/graphql/staff";
import { isDate } from "@/ui/calendar-layout";

// The address of the calendar holds the day, the view and the filter, so a link or a reload shows the same.
// See "Decided" in MVP-F7, docs/milestones/mvp/frontend.md#mvp-f7-calendar.

export const DAY_PARAM = "day";
export const VIEW_PARAM = "view";
export const SEARCH_PARAM = "search";
export const PAGE_PARAM = "page";
export const LOCATION_PARAM = "location";
export const VISIT_PARAM = "visit";

/** Cancelled visits free their time, so the calendar leaves them out; the start page counts the same visits. */
export const SHOWN_STATUSES: AppointmentStatus[] = ["HELD", "SCHEDULED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS", "COMPLETED", "INCOMPLETE", "NO_SHOW"];

/** Employees shown at once. See "Decided" in MVP-F7. */
export const EMPLOYEES_PER_PAGE = 20;

export type CalendarView = "day" | "week";

export interface CalendarState {
  day: string;
  view: CalendarView;
  search: string;
  page: number;
  location: string | null;
}

const text = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

/** The state of the address, with today in the zone of the location when it names no valid day. */
export function calendarState(query: Record<string, string | string[] | undefined>, today: string): CalendarState {
  const page = Number(text(query[PAGE_PARAM]));
  return {
    day: isDate(query[DAY_PARAM]) ? (query[DAY_PARAM] as string) : today,
    view: query[VIEW_PARAM] === "week" ? "week" : "day",
    search: text(query[SEARCH_PARAM]).trim(),
    page: Number.isInteger(page) && page > 1 ? page : 1,
    location: text(query[LOCATION_PARAM]) || null,
  };
}

export const calendarPath = (slug: string) => `/t/${encodeURIComponent(slug)}/calendar`;

/** The address of a state of the calendar. Values that are the default stay out of it. */
export function calendarHref(slug: string, state: CalendarState, today: string, visit: string | null = null): string {
  const query = new URLSearchParams();
  if (state.day !== today) query.set(DAY_PARAM, state.day);
  if (state.view !== "day") query.set(VIEW_PARAM, state.view);
  if (state.search) query.set(SEARCH_PARAM, state.search);
  if (state.page > 1) query.set(PAGE_PARAM, String(state.page));
  if (state.location) query.set(LOCATION_PARAM, state.location);
  if (visit) query.set(VISIT_PARAM, visit);
  const text = query.toString();
  return text ? `${calendarPath(slug)}?${text}` : calendarPath(slug);
}

/** True for an employee who still works on the day: without a last working day before it. */
export function worksOn(employee: { leftOn: string | null }, day: string): boolean {
  return !employee.leftOn || employee.leftOn >= day;
}

/** Employees whose name or position contains the search, ignoring case. */
export function matching<T extends { fullName: string; position: string | null }>(employees: T[], search: string): T[] {
  const needle = search.toLowerCase();
  return needle ? employees.filter((employee) => `${employee.fullName} ${employee.position ?? ""}`.toLowerCase().includes(needle)) : employees;
}

/**
 * The location the calendar shows (#161, decided by team in owner's absence, owner may revisit): one location at a
 * time, in its zone and hours. It is the one in the address, else the first of the person's own locations, else the
 * first. `shown` are the locations offered: the person's own, or all for a person of every location. `asked` is the
 * location of the address only while it exists and is in reach, so links and live updates never keep a bad id.
 */
export function locationChoice<Location extends { id: string }>(
  locations: readonly Location[],
  asked: string | null,
  own: readonly string[],
): { location: Location | undefined; shown: Location[]; asked: string | null } {
  const reachable = own.length > 0 ? locations.filter((location) => own.includes(location.id)) : [...locations];
  const shown = reachable.length > 0 ? reachable : [...locations];
  const found = asked ? shown.find((location) => location.id === asked) : undefined;
  return { location: found ?? shown[0], shown, asked: found ? found.id : null };
}
