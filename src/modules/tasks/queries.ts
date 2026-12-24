import type { Prisma } from "@/generated/prisma/client";
import { isAttachmentSubject, subjectLabel } from "@/modules/files/subjects";
import { oldestLocationId, paymentsInRange } from "@/modules/finance";
import { membershipsByIds, memberNames } from "@/modules/team/queries";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { isUuid } from "@/platform/ids";
import { scopeFilter, type ScopeFilter } from "@/platform/permissions";
import { actorName } from "@/platform/transitions/history";
import { withTenant } from "@/platform/tenancy";
import { pageCursor, pageSize } from "@/platform/paging";

// Reading tasks (PILOT-B10). Who sees a task:
// - its person always;
// - with the range "all" of task.read, also the tasks of others, if they may read the record of the task;
// - a task without a person: everyone who may read its record. Without a record, everyone with the range "all".
// The records are those that files can be attached to, with the same read permissions and ranges, and payments, which
// only tasks of the system name (PILOT-B5): money that the owner has to settle.

const NO_ONE = "00000000-0000-0000-0000-000000000000";

export type TaskRow = Prisma.TaskGetPayload<object>;

/**
 * The tasks a range of task.read can reach before the records are checked: with "own", the person's tasks and the
 * tasks without a person that have a record. Notices of tasks use it as the range of the table task.
 */
export function tasksInRange(filter: ScopeFilter): Prisma.TaskWhereInput {
  if (filter.scope !== "OWN") return {};
  return { OR: [{ assigneeMembershipId: filter.membershipId ?? NO_ONE }, { assigneeMembershipId: null, subjectId: { not: null } }] };
}

const PAYMENT_SUBJECT = "PAYMENT";

/** The name of the customer of a payment that the person reaches with payment.read, or null. Cost: two reads. */
async function paymentLabel(tx: Transaction, context: RequestContext, id: string): Promise<string | null> {
  if (!context.can("payment.read")) return null;
  const where = { AND: [{ id }, paymentsInRange(scopeFilter(context, "payment.read"), await oldestLocationId(tx))] };
  return (await tx.payment.findFirst({ where, select: { customer: { select: { displayName: true } } } }))?.customer.displayName ?? null;
}

/**
 * The label of the record of a task as the person may see it: null if the task has no record, undefined if the person
 * may not read the record. Cost: one read for a task with a record.
 */
async function recordLabel(tx: Transaction, context: RequestContext, row: TaskRow): Promise<string | null | undefined> {
  if (!row.subjectType || !row.subjectId) return null;
  const type = row.subjectType.toUpperCase();
  if (type === PAYMENT_SUBJECT) return (await paymentLabel(tx, context, row.subjectId)) ?? undefined;
  if (!isAttachmentSubject(type)) return undefined;
  return (await subjectLabel(tx, context, type, row.subjectId, "read")) ?? undefined;
}

/** Whether the person sees the task, and the label of its record if they may read it. */
export async function seen(tx: Transaction, context: RequestContext, row: TaskRow): Promise<{ visible: boolean; label: string | null | undefined }> {
  const filter = scopeFilter(context, "task.read");
  const label = await recordLabel(tx, context, row);
  const mine = filter.membershipId !== null && row.assigneeMembershipId === filter.membershipId;
  if (mine) return { visible: true, label };
  const recordOk = label !== undefined;
  if (row.assigneeMembershipId) return { visible: filter.scope !== "OWN" && recordOk, label };
  return { visible: row.subjectId ? recordOk : filter.scope !== "OWN", label };
}

/** Tasks in the shape of the schema. A record the person may not read is left out. Cost: two reads of members. */
async function shape(tx: Transaction, context: RequestContext, rows: { row: TaskRow; label: string | null | undefined }[]) {
  const assignees = await membershipsByIds(tx, context, rows.map(({ row }) => row.assigneeMembershipId));
  const names = await memberNames(tx, rows.map(({ row }) => (row.createdByType === "member" ? row.createdById : null)));
  return rows.map(({ row, label }) => ({
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
    title: row.title,
    subject: row.subjectType && row.subjectId && typeof label === "string" ? { type: row.subjectType.toUpperCase(), id: row.subjectId, label } : null,
    assignee: row.assigneeMembershipId ? (assignees.get(row.assigneeMembershipId) ?? null) : null,
    dueAt: row.dueAt,
    doneAt: row.doneAt,
    createdBy: {
      type: row.createdByType.toUpperCase(),
      id: row.createdById,
      name: (row.createdById && names.get(row.createdById)) || actorName(row.createdByType),
    },
  }));
}

/** A task the person sees, read in their transaction, or null. */
export async function visibleTask(tx: Transaction, context: RequestContext, id: string): Promise<TaskRow | null> {
  const row = await tx.task.findFirst({ where: { id } });
  return row && (await seen(tx, context, row)).visible ? row : null;
}

/** `task` of a payload: the task as it is now, or null if the person does not see it. */
export async function readTask(context: RequestContext, id: string) {
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.task.findFirst({ where: { id } });
    if (!row) return null;
    const { visible, label } = await seen(tx, context, row);
    return visible ? (await shape(tx, context, [{ row, label }]))[0] : null;
  });
}

/**
 * `tasks`, newest first, filtered by person, record and done. A page can be shorter than asked when tasks on it are not
 * seen by the person; hasNextPage still tells whether more follow.
 * Cost: one read of the page, one read per task with a record, two reads of members.
 */
export async function readTasks(context: RequestContext, args: Record<string, unknown>) {
  const filter = scopeFilter(context, "task.read");
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  const subject = args.subject as { type: string; id: string } | null | undefined;
  const empty = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: null };
  if ((args.assigneeId != null && !isUuid(String(args.assigneeId))) || (subject && !isUuid(subject.id))) return empty;
  const where: Prisma.TaskWhereInput = {
    AND: [
      tasksInRange(filter),
      args.assigneeId != null ? { assigneeMembershipId: String(args.assigneeId) } : {},
      subject ? { subjectType: subject.type.toLowerCase(), subjectId: subject.id } : {},
      args.done == null ? {} : args.done ? { doneAt: { not: null } } : { doneAt: null },
    ],
  };
  return withTenant(context.tenantId, async (tx) => {
    const rows = await tx.task.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: first + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });
    const page = rows.slice(0, first);
    const checked = [];
    for (const row of page) {
      const { visible, label } = await seen(tx, context, row);
      if (visible) checked.push({ row, label });
    }
    return { nodes: await shape(tx, context, checked), pageInfo: { hasNextPage: rows.length > first, endCursor: page.at(-1)?.id ?? null }, totalCount: null };
  });
}
