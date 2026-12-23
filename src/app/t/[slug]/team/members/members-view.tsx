"use client";

import { Users } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import {
  MemberInvitationRevokeDocument,
  MemberReinviteDocument,
  MemberRestoreDocument,
  MembersDocument,
  MemberSuspendDocument,
  type MembersQuery,
} from "@/generated/graphql/staff";
import { ActionButton } from "@/ui/action-button";
import { Button } from "@/ui/button";
import { DataTable, type Column } from "@/ui/data-table";
import { useConnection, useRunChange } from "@/ui/data/client";
import { useCan, useShell } from "@/ui/data/shell";
import { EmptyState } from "@/ui/empty-state";
import { FilterBar, searchFilter, useUrlFilters } from "@/ui/filter-bar";
import { formatDay, formatMoment } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { useToast } from "@/ui/toast";
import { INVITATION_DAYS } from "@/modules/team/rules";
import { InviteButton } from "./invite-button";
import { isLastOwner, roleSentence, type Choices, type Member } from "./members-shared";
import { InviteDrawer } from "./invite-drawer";
import { INVITE_PARAM } from "./member-paths";
import { RemoveDialog } from "./remove-dialog";
import { RoleDrawer } from "./role-drawer";

const FILTERS = [searchFilter("search", t("members.searchLabel"), t("members.searchPlaceholder"))];

/**
 * The members of the company with their role, locations and status, and what can be done with each.
 * The invitation opens through the URL, so the employees page can link to it.
 */
export function MembersView({ initial, search, choices }: { initial: MembersQuery["members"]; search: string | null; choices: Choices }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const toast = useToast();
  const run = useRunChange();
  const shell = useShell();
  const canManage = useCan("member.manage");
  const filters = useUrlFilters(FILTERS);
  const variables = useMemo(() => ({ search }), [search]);
  const pick = useCallback((result: MembersQuery) => result.members, []);
  const connection = useConnection(MembersDocument, initial, variables, pick);
  const { hasNextPage, loadMore, loadingMore, error, upsert } = connection;
  // The list shows no removed members, as the server does; one removed or withdrawn here leaves it at once.
  const nodes = useMemo(() => connection.nodes.filter((member) => member.status !== "REMOVED"), [connection.nodes]);
  // The members of the company, not only those of the search or the pages loaded: a row changed here replaces its copy.
  const everyone = useMemo(() => {
    const byId = new Map(choices.active.nodes.map((member) => [member.id, member as Member]));
    for (const member of connection.nodes) byId.set(member.id, member);
    return [...byId.values()];
  }, [choices.active.nodes, connection.nodes]);
  const [roleOf, setRoleOf] = useState<Member | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const zone = choices.tenant.timeZone;

  const invite = params.get(INVITE_PARAM);
  const closeInvite = () => {
    const next = new URLSearchParams(params.toString());
    next.delete(INVITE_PARAM);
    const query = next.toString();
    window.history.pushState(null, "", query ? `${pathname}?${query}` : pathname);
  };

  const done = (member: unknown) => upsert(member as Member);

  function actions(member: Member) {
    if (!canManage) return null;
    const events = new Set(member.allowedEvents);
    const lastOwner = isLastOwner(member, everyone) ? t("members.lastOwner") : undefined;
    const vars = { id: member.id, version: member.version };
    return (
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("members.actionsFor", { name: member.name })}>
        {member.status === "INVITED" && events.has("reinvited") && (
          <ActionButton run={(key) => run(MemberReinviteDocument, { ...vars, roleId: member.role.id }, "memberReinvite", key)} successMessage={t("members.resent", { email: member.email })} onDone={done}>
            {t("members.resend")}
          </ActionButton>
        )}
        {events.has("invitation_revoked") && (
          <ActionButton
            run={(key) => run(MemberInvitationRevokeDocument, vars, "memberInvitationRevoke", key)}
            confirm={{ title: t("members.withdrawTitle", { email: member.email }), consequence: t("members.withdrawConsequence"), confirmLabel: t("members.withdraw"), destructive: true }}
            successMessage={t("members.withdrawn", { email: member.email })}
            onDone={done}
          >
            {t("members.withdraw")}
          </ActionButton>
        )}
        {member.status !== "INVITED" && member.status !== "REMOVED" && (
          <Button onClick={() => setRoleOf(member)} disabledReason={lastOwner}>
            {t("members.changeRole")}
          </Button>
        )}
        {events.has("access_suspended") && (
          <ActionButton
            run={(key) => run(MemberSuspendDocument, vars, "memberSuspend", key)}
            confirm={{ title: t("members.suspendTitle", { name: member.name }), consequence: t("members.suspendConsequence", { name: member.name }), confirmLabel: t("members.suspend"), destructive: true }}
            successMessage={t("members.suspended", { name: member.name })}
            onDone={done}
            disabledReason={lastOwner}
          >
            {t("members.suspend")}
          </ActionButton>
        )}
        {events.has("access_restored") && (
          <ActionButton run={(key) => run(MemberRestoreDocument, vars, "memberRestore", key)} successMessage={t("members.restored", { name: member.name })} onDone={done}>
            {t("members.restore")}
          </ActionButton>
        )}
        {events.has("member_removed") && (
          <Button tone="dangerQuiet" onClick={() => setRemoving(member)} disabledReason={lastOwner}>
            {t("members.remove")}
          </Button>
        )}
      </div>
    );
  }

  const columns: Column<Member>[] = [
    {
      key: "name",
      header: t("members.columnName"),
      primary: true,
      cell: (member) => (
        <span className="flex flex-col">
          <span className="font-medium">{member.name}</span>
          {member.name !== member.email && <span className="text-sm text-text-muted">{member.email}</span>}
        </span>
      ),
    },
    { key: "role", header: t("members.columnRole"), cell: (member) => member.role.name },
    { key: "locations", header: t("members.columnLocations"), cell: (member) => (member.locations.length === 0 ? t("members.allLocations") : member.locations.map((location) => location.name).join(", ")) },
    {
      key: "status",
      header: t("members.columnStatus"),
      cell: (member) => (
        <StatusBadge
          machine="membership"
          state={member.status}
          label={member.status === "INVITED" && member.invitationExpiresAt ? t("members.invitedUntil", { date: formatDay(member.invitationExpiresAt, zone) }) : undefined}
        />
      ),
    },
    { key: "lastSeen", header: t("members.columnLastSeen"), cell: (member) => (member.lastSeenAt ? formatMoment(member.lastSeenAt, zone) : t("members.never")) },
    ...(canManage ? [{ key: "actions", header: t("members.columnActions"), cell: actions }] : []),
  ];

  return (
    <>
      <FilterBar state={filters} />
      <DataTable
        caption={t("members.title")}
        columns={columns}
        rows={nodes}
        hasNextPage={hasNextPage}
        onLoadMore={loadMore}
        loadingMore={loadingMore}
        loading={filters.pending}
        filtersActive={filters.activeCount > 0}
        error={error ? { reference: error.kind === "failed" ? error.requestId : null, onRetry: loadMore } : null}
        empty={<EmptyState icon={<Users size={32} />} title={t("members.empty")} description={t("members.emptyHint")} action={<InviteButton />} />}
        noResults={
          <EmptyState
            title={t("members.noResults")}
            description={t("common.activeFilters", { count: filters.activeCount })}
            action={<Button onClick={filters.clear}>{t("common.clearFilters")}</Button>}
          />
        }
      />
      <section className="mt-8 flex flex-col gap-2" aria-labelledby="roles-title">
        <h2 id="roles-title" className="text-lg font-semibold">
          {t("members.rolesTitle")}
        </h2>
        <p className="text-text-muted">{t("members.rolesIntro")}</p>
        <ul className="flex flex-col gap-1">
          {choices.roles.map((role) => (
            <li key={role.id}>{roleSentence(role.key, role.name)}</li>
          ))}
        </ul>
      </section>
      {canManage && invite !== null && (
        <InviteDrawer
          key={invite}
          employeeId={invite}
          choices={choices}
          searchHref={(email) => `/t/${encodeURIComponent(shell.slug)}/team/members?search=${encodeURIComponent(email)}`}
          onClose={closeInvite}
          onSaved={(member) => {
            toast({ tone: "success", message: t("members.sent", { email: member.email, days: INVITATION_DAYS }) });
            upsert(member);
            closeInvite();
          }}
        />
      )}
      {roleOf && (
        <RoleDrawer
          member={roleOf}
          choices={choices}
          onClose={() => setRoleOf(null)}
          onSaved={(member) => {
            toast({ tone: "success", message: t("members.roleSaved", { name: member.name, role: member.role.name }) });
            upsert(member);
            setRoleOf(null);
          }}
        />
      )}
      {removing && (
        <RemoveDialog
          member={removing}
          others={everyone.filter((other) => other.id !== removing.id && other.status === "ACTIVE")}
          zone={zone}
          slug={shell.slug}
          onClose={() => setRemoving(null)}
          onDone={(member) => {
            upsert(member);
            setRemoving(null);
          }}
        />
      )}
    </>
  );
}
