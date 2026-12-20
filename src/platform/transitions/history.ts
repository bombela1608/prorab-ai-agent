import type { Transaction } from "@/platform/db";
import { AppError } from "@/platform/errors";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { isUuid } from "@/platform/ids";
import { scopeFilter, type ScopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { hasMessage, t } from "@/ui/messages";

// The operation `history`: the status changes of one record, newest first.

/** Largest page of history. See "Order of lists" in docs/api/README.md#graphql-conventions. */
export const HISTORY_MAX_PAGE = 100;

/**
 * Name of an actor that is not a member, or of a member whose membership is gone, from the message files (#137). The
 * same names are in the timeline of a customer.
 */
export function actorName(type: string): string {
  const key = `timeline.actor.${type}`;
  return hasMessage(key) ? t(key) : type;
}

type Args = { subject: { type: string; id: string }; first?: number | null; after?: string | null };

/** A kind of record with history: the permission that reads it, and whether a record is in the range of a filter. */
export interface HistorySubject {
  permission: string;
  reaches(tx: Transaction, filter: ScopeFilter, id: string): Promise<boolean>;
  /**
   * Records whose changes belong to the history of this one and are read with its permission, such as the visits of an
   * order (#254). Their type is a subject type, as APPOINTMENT.
   */
  related?(tx: Transaction, id: string): Promise<{ type: string; ids: string[] }[]>;
}

const SUBJECTS = new Map<string, HistorySubject>();

/**
 * Makes the history of a subject type readable. Each module adds the records it owns when it loads; other types have
 * no history for anyone. See "Subjects" in docs/api/README.md#graphql-conventions.
 */
export function addHistorySubject(type: string, subject: HistorySubject): void {
  SUBJECTS.set(type, subject);
}

/**
 * Resolver of `history`, with the names of the members who acted. The person needs the read permission of the subject
 * type, and the record must be in its range; otherwise the record has no history. Cost: one query of state_transition
 * by its index (tenant_id, entity_type, entity_id, created_at) and one of the names. A person with a range "own" or
 * limited to locations adds one read of the record, two for invoices and payments. An order adds one read of the ids of
 * its visits, whose changes are part of its history.
 */
export async function history(_parent: unknown, args: Args, context: GraphQLContext) {
  const session = allowed(context, "history.read");
  const { subject } = args;
  if (!isUuid(subject.id)) throw new AppError("VALIDATION", "The id of the subject is not valid.");
  if (args.after != null && !isUuid(args.after)) throw new AppError("VALIDATION", "The cursor is not valid.");
  const first = Math.min(Math.max(args.first ?? HISTORY_MAX_PAGE, 1), HISTORY_MAX_PAGE);
  const empty = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: null };
  const kind = SUBJECTS.get(subject.type);
  if (!kind || !session.can(kind.permission)) return empty;
  const filter = scopeFilter(session, kind.permission);
  const entityType = subject.type.toLowerCase();
  const result = await withTenant(session.tenantId, async (tx) => {
    const everything = filter.scope === "ALL" && filter.locationIds === null;
    if (!everything && !(await kind.reaches(tx, filter, subject.id))) return null;
    const related = (await kind.related?.(tx, subject.id)) ?? [];
    const rows = await tx.stateTransition.findMany({
      where: {
        OR: [{ entityType, entityId: subject.id }, ...related.filter((entry) => entry.ids.length > 0).map((entry) => ({ entityType: entry.type.toLowerCase(), entityId: { in: entry.ids } }))],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: first + 1,
      ...(args.after ? { cursor: { id: args.after }, skip: 1 } : {}),
    });
    const memberIds = [...new Set(rows.flatMap((row) => (row.actorType === "member" && row.actorId ? [row.actorId] : [])))];
    const members = await tx.membership.findMany({ where: { id: { in: memberIds } }, select: { id: true, email: true, employees: { select: { fullName: true }, take: 1 }, user: { select: { fullName: true } } } });
    return { rows, names: new Map(members.map((member) => [member.id, member.employees[0]?.fullName ?? member.user?.fullName ?? member.email])) };
  });
  if (!result) return empty;
  const { rows, names } = result;
  const nodes = rows.slice(0, first).map((row) => ({
    id: row.id,
    subjectType: row.entityType.toUpperCase(),
    from: row.fromState,
    event: row.event,
    to: row.toState,
    actor: { type: row.actorType.toUpperCase(), id: row.actorId, name: (row.actorId && names.get(row.actorId)) || actorName(row.actorType) },
    reason: row.reason,
    occurredAt: row.occurredAt,
  }));
  return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null }, totalCount: null };
}
