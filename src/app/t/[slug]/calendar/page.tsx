import type { Metadata } from "next";
import {
  CalendarEmployeesDocument,
  CalendarSettingDocument,
  CalendarTimeOffDocument,
  CalendarVisitsDocument,
  type AppointmentStatus,
  type CalendarEmployeesQuery,
  type CalendarVisitFragment,
  type CalendarVisitsQuery,
} from "@/generated/graphql/staff";
import { requireStaff, runOperation, type StaffContext } from "@/platform/pages";
import { dateInZone } from "@/platform/time/zones";
import { periodOf, weekDates, type BusinessHours } from "@/ui/calendar-layout";
import { t } from "@/ui/messages";
import { calendarState, EMPLOYEES_PER_PAGE, matching, worksOn } from "./calendar-paths";
import { CalendarView } from "./calendar-view";

export const metadata: Metadata = { title: t("calendar.title") };

/** Cancelled visits free their time, so the calendar leaves them out. */
const SHOWN_STATUSES: AppointmentStatus[] = ["HELD", "SCHEDULED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS", "COMPLETED", "INCOMPLETE", "NO_SHOW"];

async function allEmployees(context: StaffContext) {
  const employees = [];
  let after: string | null = null;
  do {
    const page: CalendarEmployeesQuery = await runOperation(context, CalendarEmployeesDocument, { after });
    employees.push(...page.employees.nodes);
    after = page.employees.pageInfo.hasNextPage ? page.employees.pageInfo.endCursor : null;
  } while (after);
  return employees;
}

async function allVisits(context: StaffContext, variables: { period: { from: string; to: string }; employeeIds: string[]; locationId: string | null }) {
  const visits: CalendarVisitFragment[] = [];
  let after: string | null = null;
  do {
    const page: CalendarVisitsQuery = await runOperation(context, CalendarVisitsDocument, { ...variables, status: SHOWN_STATUSES, after });
    visits.push(...page.appointments.nodes);
    after = page.appointments.pageInfo.hasNextPage ? page.appointments.pageInfo.endCursor : null;
  } while (after);
  return visits;
}

/**
 * Who works where: a day with a column per employee, or a week with a row per employee, 20 employees at once.
 * Cost: `CalendarSetting`, `CalendarEmployees` once per 100 employees, `CalendarVisits` once per 100 visits, `CalendarTimeOff`.
 */
export default async function CalendarPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "schedule.read");
  const [setting, employees] = await Promise.all([runOperation(context, CalendarSettingDocument, {}), allEmployees(context)]);
  const locations = setting.locations.nodes.filter((location) => !location.archivedAt);
  const chosen = typeof query.location === "string" ? locations.find((location) => location.id === query.location) : undefined;
  const location = chosen ?? locations[0];
  const zone = location?.timeZone ?? setting.tenant.timeZone;
  const today = dateInZone(new Date(), zone);
  const state = calendarState(query, today);
  const dates = state.view === "week" ? weekDates(state.day) : [state.day];
  const period = periodOf(dates, zone);

  const working = matching(
    employees.filter((employee) => worksOn(employee, today)),
    state.search,
  ).sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id));
  const pages = Math.max(1, Math.ceil(working.length / EMPLOYEES_PER_PAGE));
  const page = Math.min(state.page, pages);
  const shown = working.slice((page - 1) * EMPLOYEES_PER_PAGE, page * EMPLOYEES_PER_PAGE);
  const employeeIds = shown.map((employee) => employee.id);
  const [visits, timeOff] =
    employeeIds.length > 0
      ? await Promise.all([
          allVisits(context, { period, employeeIds, locationId: chosen ? chosen.id : null }),
          runOperation(context, CalendarTimeOffDocument, { period, employeeIds }),
        ])
      : [[], { timeOff: [] }];

  return (
    <CalendarView
      slug={slug}
      state={{ ...state, page }}
      today={today}
      dates={dates}
      zone={zone}
      hours={(location?.businessHours ?? { weekly: {} }) as BusinessHours}
      locations={locations.map((entry) => ({ id: entry.id, name: entry.name }))}
      locationId={location?.id ?? null}
      employees={shown}
      pages={pages}
      total={working.length}
      visits={visits}
      timeOff={timeOff.timeOff}
      can={{
        manage: context.session.can("schedule.manage"),
        report: context.session.can("work.perform"),
        newOrder: context.session.can("order.manage"),
        openOrder: context.session.can("order.read"),
      }}
    />
  );
}
