"use client";

import { Users } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { EmployeesDocument, type EmployeesQuery } from "@/generated/graphql/staff";
import Link from "next/link";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection } from "@/ui/data/client";
import { useCan, useShell } from "@/ui/data/shell";
import { hasPage } from "@/ui/menu";
import { EmptyState } from "@/ui/empty-state";
import { formatCalendarDate } from "@/ui/format";
import { FilterBar, searchFilter, useUrlFilters } from "@/ui/filter-bar";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { useToast } from "@/ui/toast";
import { AddEmployeeButton } from "./add-employee-button";
import { EMPLOYEE_PARAM } from "./employee-paths";
import { EmployeeDrawer, type EmployeeRow } from "./employee-drawer";
import type { Skill } from "../../skills/skill-fields";
import { inviteHref } from "../members/member-paths";
import { useFromStart, useNextStep } from "../../back-to-start";
import { invitable } from "../members/members-shared";

const FILTERS = [searchFilter("search", t("employees.searchLabel"), t("employees.searchPlaceholder"))];

const columns = (inviteHref: ((row: EmployeeRow) => string) | null): Column<EmployeeRow>[] => [
  { key: "name", header: t("employees.columnName"), cell: (row) => row.fullName, primary: true },
  { key: "position", header: t("employees.columnPosition"), cell: (row) => row.position ?? t("employees.noPosition") },
  {
    key: "login",
    header: t("employees.columnLogin"),
    cell: (row) =>
      !invitable(row) && row.membership ? (
        <StatusBadge machine="membership" state={row.membership.status} label={row.membership.status === "ACTIVE" ? row.membership.role.name : undefined} />
      ) : (
        // A removed login can be invited again, as the invitation drawer offers it (#159).
        <span className="inline-flex items-center gap-3">
          <StatusBadge machine="membership" state={row.membership?.status ?? "NONE"} />
          {inviteHref && (
            <Link href={inviteHref(row)} aria-label={t("employees.inviteLabel", { name: row.fullName })} className="font-medium text-brand underline" onClick={(event) => event.stopPropagation()}>
              {t("employees.invite")}
            </Link>
          )}
        </span>
      ),
  },
  {
    key: "skills",
    header: t("employees.columnSkills"),
    cell: (row) => (row.skills.length > 0 ? row.skills.map((skill) => skill.name).join(", ") : "—"),
    isEmpty: (row) => row.skills.length === 0,
  },
  { key: "since", header: t("employees.columnSince"), cell: (row) => (row.hiredOn ? formatCalendarDate(row.hiredOn) : "—") },
];

/**
 * List, search, add and edit of employees. The open employee is in the URL, so a link opens it.
 * Opening and closing change only the URL, through the History API, so the page is not loaded again.
 */
export function EmployeesView({ initial, search, skills }: { initial: EmployeesQuery["employees"]; search: string | null; skills: Skill[] }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const toast = useToast();
  const fromStart = useFromStart();
  const nextStep = useNextStep();
  const canManage = useCan("employee.manage");
  const shell = useShell();
  // "Invite" opens the invitation of the members page, if the person may invite.
  const canInvite = hasPage(shell.slug, "/team/members", (permission) => shell.permissions.includes(permission)) && shell.permissions.includes("member.manage");
  const inviteLink = canInvite ? (row: EmployeeRow) => inviteHref(shell.slug, row.id) : null;
  const filters = useUrlFilters(FILTERS);
  const variables = useMemo(() => ({ search }), [search]);
  const pick = useCallback((result: EmployeesQuery) => result.employees, []);
  const { nodes, hasNextPage, loadMore, loadingMore, error, upsert } = useConnection(EmployeesDocument, initial, variables, pick);

  const selected = params.get(EMPLOYEE_PARAM);
  const editing = selected && selected !== "new" ? (nodes.find((row) => row.id === selected) ?? null) : null;
  const drawerOpen = canManage && (selected === "new" || editing !== null);

  const openUrl = (value: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(EMPLOYEE_PARAM, value);
    else next.delete(EMPLOYEE_PARAM);
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };

  // The schema has no query for one employee, so only a loaded one can be opened. See the open points of MVP-F1.
  const missing = canManage && selected !== null && selected !== "new" && editing === null && !filters.pending;

  return (
    <>
      {missing && (
        <Callout tone="warning" className="mb-4" action={<Link href={openUrl(null)} className="font-medium text-brand underline">{t("errors.backToList")}</Link>}>
          {t("errors.notFound")}
        </Callout>
      )}
      <FilterBar state={filters} />
      <DataTable
        caption={t("employees.title")}
        columns={columns(inviteLink)}
        rows={nodes}
        hasNextPage={hasNextPage}
        onLoadMore={loadMore}
        loadingMore={loadingMore}
        loading={filters.pending}
        onOpen={canManage ? (row) => window.history.pushState(null, "", openUrl(row.id)) : undefined}
        filtersActive={filters.activeCount > 0}
        error={error ? { reference: error.kind === "failed" ? error.requestId : null, onRetry: loadMore } : null}
        empty={<EmptyState icon={<Users size={32} />} title={t("employees.empty")} description={t("employees.emptyHint")} action={<AddEmployeeButton />} />}
        noResults={
          <EmptyState
            title={t("employees.noResults")}
            description={t("common.activeFilters", { count: filters.activeCount })}
            action={<Button onClick={filters.clear}>{t("common.clearFilters")}</Button>}
          />
        }
      />
      {nodes.length > 0 && <p className="mt-4 text-sm text-text-muted">{t("employees.footer")}</p>}
      {drawerOpen && (
        <EmployeeDrawer
          key={selected}
          employee={editing}
          skills={skills}
          listHref={openUrl(null)}
          onClose={() => window.history.pushState(null, "", openUrl(null))}
          onSaved={(saved, created) => {
            toast({ tone: "success", message: t(created ? "employees.added" : "employees.saved", { name: saved.fullName }) });
            upsert(saved);
            // From the setup, a new employee completes the team step, so the next step opens at once (#366).
            if (created && fromStart) return void nextStep();
            window.history.replaceState(null, "", openUrl(null));
          }}
        />
      )}
    </>
  );
}
