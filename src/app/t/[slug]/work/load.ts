import { WorkSettingDocument, WorkVisitsDocument, type WorkVisitsQuery } from "@/generated/graphql/staff";
import { runOperation, type StaffContext } from "@/platform/pages";
import { dayInZone } from "@/platform/time/zones";
import { DAYS_AHEAD, type WorkVisit } from "./work-model";
import { DAY_MS } from "@/platform/time/units";

/**
 * The visits of the person's employee from the start of today until the end of the 7th day ahead, in the time zone
 * of the company. Cost: `WorkSetting`, and `WorkVisits` once per 100 visits.
 */
export async function myVisits(context: StaffContext) {
  const setting = await runOperation(context, WorkSettingDocument, {});
  const zone = setting.tenant.timeZone;
  const employeeId = setting.me.employee?.id ?? null;
  const memberId = setting.me.id;
  if (!employeeId) return { zone, employeeId, memberId, visits: [] as WorkVisit[] };
  const today = dayInZone(new Date(), zone);
  // The start of the day after the last one; noon keeps clock changes from moving it to another day.
  const end = dayInZone(new Date(today.from.getTime() + DAYS_AHEAD * DAY_MS + DAY_MS / 2), zone).to;
  const visits: WorkVisit[] = [];
  let after: string | null = null;
  do {
    const page: WorkVisitsQuery = await runOperation(context, WorkVisitsDocument, {
      period: { from: today.from.toISOString(), to: end.toISOString() },
      employeeIds: [employeeId],
      after,
    });
    visits.push(...page.appointments.nodes);
    after = page.appointments.pageInfo.hasNextPage ? page.appointments.pageInfo.endCursor : null;
  } while (after);
  return { zone, employeeId, memberId, visits };
}
