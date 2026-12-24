import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ShiftsSettingDocument, ShiftsWeekDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { dateInZone } from "@/platform/time/zones";
import { addDays } from "@/ui/calendar-layout";
import { hasPage } from "@/ui/menu";
import { t } from "@/ui/messages";
import { BackToStart } from "../../back-to-start";
import { allEmployees } from "../../calendar/load";
import { locationChoice, worksOn } from "../../calendar/calendar-paths";
import { LOCATION_PARAM, SHIFT_MANAGE, SHIFTS_PATH, WEEK_PARAM, weekOf, weekPeriod } from "./shifts-model";
import { ShiftsView } from "./shifts-view";

export const metadata: Metadata = { title: t("shifts.title") };

const text = (value: string | string[] | undefined) => (typeof value === "string" ? value : null);

/**
 * The shifts of one week, a row per employee, for HR and the office (PILOT-F8.1). Only shift.manage changes them.
 * Cost: `ShiftsSetting`, `CalendarEmployees` once per 100 employees, `ShiftsWeek` once for this week and the last.
 */
export default async function ShiftsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug);
  // The menu says who opens the page, so the menu and the page never disagree.
  if (!hasPage(slug, SHIFTS_PATH, (permission) => context.session.can(permission))) notFound();
  const [setting, employees] = await Promise.all([runOperation(context, ShiftsSettingDocument, {}), allEmployees(context)]);
  const { location, shown: locations, asked } = locationChoice(
    setting.locations.nodes.filter((entry) => !entry.archivedAt),
    text(query[LOCATION_PARAM]),
    setting.me.locations.map((entry) => entry.id),
  );
  const zone = location?.timeZone ?? setting.tenant.timeZone;
  const today = dateInZone(new Date(), zone);
  const monday = weekOf(text(query[WEEK_PARAM]), today);
  // Last week comes in the same call, for "Copy last week".
  const week = await runOperation(context, ShiftsWeekDocument, { period: { from: weekPeriod(addDays(monday, -7), zone).from, to: weekPeriod(monday, zone).to } });
  const working = employees.filter((employee) => worksOn(employee, monday)).sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id));

  return (
    <>
      <BackToStart />
      <ShiftsView
        key={`${monday}:${location?.id ?? ""}`}
        slug={slug}
        monday={monday}
        today={today}
        zone={zone}
        locations={locations.map((entry) => ({ id: entry.id, name: entry.name }))}
        locationId={location?.id ?? null}
        askedLocation={asked}
        employees={working.map((employee) => ({ id: employee.id, fullName: employee.fullName }))}
        shifts={week.shifts}
        timeOff={week.timeOff}
        canManage={context.session.can(SHIFT_MANAGE)}
      />
    </>
  );
}
