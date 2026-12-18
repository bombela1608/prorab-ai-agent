import type { Metadata } from "next";
import { TimeOffListDocument, TimeOffSettingDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { dateInZone } from "@/platform/time/zones";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { BackToStart } from "../../back-to-start";
import { allEmployees } from "../../calendar/load";
import { worksOn } from "../../calendar/calendar-paths";
import { AddTimeOffButton } from "./add-time-off-button";
import { EMPLOYEE_PARAM, listPeriods, PAST, WHEN_PARAM } from "./time-off-model";
import { TimeOffView } from "./time-off-view";

export const metadata: Metadata = { title: t("timeOff.title") };

const text = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

/**
 * Time off of employees, entered by owner, admin and HR, from today or of the past year, for one or all employees.
 * Cost: `TimeOffSetting`, `CalendarEmployees` once per 100 employees, `TimeOffList`.
 */
export default async function TimeOffPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "shift.manage");
  const [setting, employees] = await Promise.all([runOperation(context, TimeOffSettingDocument, {}), allEmployees(context)]);
  // The calendar shows the first location; time off is shown in its zone too.
  const zone = setting.locations.nodes.find((location) => !location.archivedAt)?.timeZone ?? setting.tenant.timeZone;
  const today = dateInZone(new Date(), zone);
  const employeeId = employees.some((employee) => employee.id === text(query[EMPLOYEE_PARAM])) ? text(query[EMPLOYEE_PARAM]) : null;
  const when = text(query[WHEN_PARAM]) === PAST ? PAST : null;
  const parts = await Promise.all(
    listPeriods(when, today, zone).map((period) => runOperation(context, TimeOffListDocument, { period, employeeIds: employeeId ? [employeeId] : null })),
  );
  // Time off that crosses the end of a part comes in both parts.
  const rows = [...new Map(parts.flatMap((part) => part.timeOff).map((entry) => [entry.id, entry])).values()].sort((a, b) => (when === PAST ? b.startsAt.localeCompare(a.startsAt) : a.startsAt.localeCompare(b.startsAt)) || a.id.localeCompare(b.id));

  return (
    <>
      <BackToStart />
      <PageHeader title={t("timeOff.title")} actions={<AddTimeOffButton />} />
      <TimeOffView
        key={`${employeeId ?? ""}:${when ?? ""}`}
        slug={slug}
        rows={rows}
        zone={zone}
        today={today}
        employees={employees.filter((employee) => worksOn(employee, today)).sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id))}
        filtered={employeeId !== null || when !== null}
      />
    </>
  );
}
