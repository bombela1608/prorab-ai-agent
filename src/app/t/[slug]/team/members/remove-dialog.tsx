"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { useQuery } from "urql";
import { MemberRemoveDocument, OpenWorkDocument, type OpenWorkQuery } from "@/generated/graphql/staff";
import { ActionButton } from "@/ui/action-button";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { useRunChange } from "@/ui/data/client";
import { Dialog } from "@/ui/dialog";
import { formatMoment } from "@/ui/format";
import { t } from "@/ui/messages";
import type { Member } from "./members-shared";
import { DAY_MS } from "@/platform/time/units";

/** How far ahead the dialog looks for open visits. Visits later than this are rare and stay where they are. */
const OPEN_WORK_DAYS = 90;

type Visit = OpenWorkQuery["appointments"]["nodes"][number];

const overlaps = (a: Visit, b: Visit) => Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt);

/** The open visits of the person, and for each whether the one who takes over is free then. */
function visitsOf(work: OpenWorkQuery | undefined, member: Member, target: Member | null) {
  const mine = member.employee?.id;
  const theirs = target?.employee?.id;
  const all = work?.appointments.nodes ?? [];
  const busy = all.filter((visit) => theirs && visit.assignees.some((employee) => employee.id === theirs));
  return all
    .filter((visit) => mine && visit.assignees.some((employee) => employee.id === mine))
    .map((visit) => ({ visit, goes: target !== null && Boolean(theirs) && !busy.some((other) => other.id !== visit.id && overlaps(visit, other)) }));
}

/**
 * Removing a person: their open visits and leads, and who takes them over. Visits at a time when that person is busy
 * stay, and the dialog links to the calendar. The server moves the work from MVP-B6 and B7 on.
 */
export function RemoveDialog({
  member,
  others,
  zone,
  slug,
  onClose,
  onDone,
}: {
  member: Member;
  others: Member[];
  zone: string;
  slug: string;
  onClose: () => void;
  onDone: (member: Member) => void;
}) {
  const run = useRunChange();
  const selectId = useId();
  const [targetId, setTargetId] = useState("");
  const target = others.find((other) => other.id === targetId) ?? null;
  // The period is fixed when the dialog opens, so the query does not change on every render.
  const [period] = useState(() => {
    const now = Date.now();
    return { from: new Date(now).toISOString(), to: new Date(now + OPEN_WORK_DAYS * DAY_MS).toISOString() };
  });
  const employeeIds = useMemo(() => [member.employee?.id, target?.employee?.id].filter((id): id is string => Boolean(id)), [member.employee?.id, target?.employee?.id]);
  // Runs also without employees: the leads depend only on the owner, and no employee ids match no visit.
  const [{ data, error, fetching }] = useQuery({ query: OpenWorkDocument, variables: { period, employeeIds, ownerId: member.id } });

  const visits = visitsOf(data, member, target);
  const leads = (data?.leads.nodes ?? []).filter((lead) => lead.owner?.id === member.id);
  const staying = target ? visits.filter((row) => !row.goes).length : 0;
  const name = member.name;

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      destructive
      title={t("members.removeTitle", { name })}
      description={t("members.removeIntro", { name })}
      actions={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <ActionButton
            tone="danger"
            run={(key) => run(MemberRemoveDocument, { id: member.id, version: member.version, reassignToId: target?.id ?? null }, "memberRemove", key)}
            successMessage={t("members.removed", { name })}
            onDone={(saved) => onDone(saved as Member)}
          >
            {t("members.removeConfirm", { name })}
          </ActionButton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <label htmlFor={selectId} className="font-medium">
            {t("members.takesOver")}
          </label>
          <select id={selectId} value={targetId} onChange={(event) => setTargetId(event.target.value)} className="min-h-control-touch lg:min-h-control rounded-control border border-border-input bg-surface px-3">
            <option value="">{t("members.nobody", { name })}</option>
            {others.map((other) => (
              <option key={other.id} value={other.id}>
                {other.name}
              </option>
            ))}
          </select>
        </div>
        <h3 className="font-semibold">{t("members.openWork")}</h3>
        {error ? (
          <p className="text-text-muted">{t("members.openWorkUnknown")}</p>
        ) : fetching && !data ? (
          <p className="text-text-muted">{t("common.loading")}</p>
        ) : visits.length === 0 && leads.length === 0 ? (
          <p className="text-text-muted">{t("members.openWorkNone")}</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th scope="col">{t("members.openWorkWhat")}</th>
                <th scope="col">{t("members.openWorkWhen")}</th>
                {target && <th scope="col">{t("members.openWorkGoes", { name: target.name })}</th>}
              </tr>
            </thead>
            <tbody>
              {visits.map(({ visit, goes }) => (
                <tr key={visit.id}>
                  <td>{[t("members.visit", { number: visit.order?.number ?? "" }), visit.order?.customer.displayName].filter(Boolean).join(", ")}</td>
                  <td>{formatMoment(visit.startsAt, zone)}</td>
                  {target && <td>{goes ? t("members.openWorkYes") : t("members.openWorkBusy", { name: target.name })}</td>}
                </tr>
              ))}
              {leads.map((lead) => (
                <tr key={lead.id}>
                  <td>{t("members.lead", { name: lead.customer?.displayName ?? lead.contactName ?? "" })}</td>
                  <td>—</td>
                  {target && <td>{t("members.openWorkYes")}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {staying > 0 && (
          <Callout tone="warning" action={<Link href={`/t/${encodeURIComponent(slug)}/calendar`} className="font-medium text-brand underline">{t("members.openCalendar")}</Link>}>
            {staying === 1 ? t("members.staysOne", { name }) : t("members.staysMany", { count: staying, name })}
          </Callout>
        )}
      </div>
    </Dialog>
  );
}
