import Link from "next/link";
import { Avatar } from "@/ui/avatar";
import { DashboardBlock } from "@/ui/dashboard-block";
import { formatCalendarDate } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import type { DashboardNumbersData } from "./dashboard-numbers";
import { employeeHref } from "./team/employees/employee-paths";

// The block "Team today" of the first screen (PILOT-F7.D22, #547): one row per employee of the location, with a status
// word (Working, Away with the last day, or Off today) and the number of their visits today. A row opens the employee.

export type TeamRows = NonNullable<DashboardNumbersData["teamToday"]>;

const BUTTON = "inline-flex min-h-control-touch lg:min-h-control items-center rounded-pill border border-border-input bg-surface px-4 font-semibold text-text hover:bg-surface-muted";
const ROW = "flex min-h-control-touch flex-wrap items-center justify-between gap-2 px-4 py-2 hover:bg-surface-muted";

const visitsText = (count: number) => (count === 1 ? t("dashboard.team.visitOne") : t("dashboard.team.visits", { count }));

export interface TeamTodayProps {
  slug: string;
  /** The rows, or null when the numbers failed; the page shows the block only with employee.read and schedule.read. */
  rows: TeamRows | null;
  /** The employees page, if the person may open it. */
  listHref?: string;
  /** The invitation of the members page, if the person may invite. */
  inviteHref?: string | null;
  className?: string;
}

export function TeamToday({ slug, rows, listHref, inviteHref, className }: TeamTodayProps) {
  return (
    <DashboardBlock
      title={t("dashboard.team.title")}
      href={listHref}
      state={rows ? "ready" : "error"}
      empty={
        rows && rows.length === 0
          ? {
              text: t("dashboard.team.empty"),
              action: inviteHref ? (
                <Link href={inviteHref} className={BUTTON}>
                  {t("dashboard.team.invite")}
                </Link>
              ) : undefined,
            }
          : null
      }
      size="tall"
      className={className}
    >
      {rows && (
        <ul className="flex flex-col divide-y divide-border py-1">
          {rows.map((row) => (
            <li key={row.employee.id}>
              <Link href={employeeHref(slug, row.employee)} className={ROW}>
                <span className="flex min-w-0 items-center gap-3">
                <Avatar name={row.employee.fullName} />
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium text-text">{row.employee.fullName}</span>
                  <span className="text-sm text-text-muted">{visitsText(row.visits)}</span>
                </span>
                </span>
                <StatusBadge
                  machine="teamToday"
                  state={row.status}
                  label={row.status === "AWAY" && row.awayUntil ? t("dashboard.team.awayUntil", { date: formatCalendarDate(row.awayUntil) }) : undefined}
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </DashboardBlock>
  );
}
