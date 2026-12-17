import { AppError } from "@/platform/errors";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { isUuid } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";

// The operation `history`: the status changes of one record, newest first.

/** Largest page of history. See "Order of lists" in docs/api/README.md#graphql-conventions. */
export const HISTORY_MAX_PAGE = 100;

/** Name of an actor that is not a member, or of a member whose membership is gone. */
const ACTOR_NAMES: Record<string, string> = {
  member: "Member",
  customer: "Customer",
  visitor: "Visitor",
  ai: "AI",
  api_key: "API key",
  workflow: "Workflow",
  support: "Support",
  system: "System",
};

type Args = { subject: { type: string; id: string }; first?: number | null; after?: string | null };

/**
 * Records whose history a person with the range "own" may read, with the column that names their owner. Leads and
 * customers are theirs if they own them, orders if they created them (MVP-B6); visits add theirs in MVP-B7.
 */
const OWNED_BY: Record<string, string> = { lead: "owner_membership_id", customer: "owner_membership_id", sales_order: "created_by_id" };

/**
 * Resolver of `history`, with the names of the members who acted. For the range "own", a record that is not theirs has
 * no history. Cost: one query of state_transition by its index (tenant_id, entity_type, entity_id, created_at), one of
 * the names, and for "own" one of the record.
 */
export async function history(_parent: unknown, args: Args, context: GraphQLContext) {
  const session = allowed(context, "history.read");
  const { subject } = args;
  if (!isUuid(subject.id)) throw new AppError("VALIDATION", "The id of the subject is not valid.");
  if (args.after != null && !isUuid(args.after)) throw new AppError("VALIDATION", "The cursor is not valid.");
  const first = Math.min(Math.max(args.first ?? HISTORY_MAX_PAGE, 1), HISTORY_MAX_PAGE);
  const filter = scopeFilter(session, "history.read");
  const entityType = subject.type.toLowerCase();
  const empty = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: null };
  const found = await withTenant(session.tenantId, async (tx) => {
    if (filter.scope === "OWN") {
      const column = OWNED_BY[entityType];
      if (!column) return null;
      // The table and column come from OWNED_BY, never from the request.
      const owned = await tx.$queryRawUnsafe<{ owner: string | null }[]>(`select ${column} as owner from "${entityType}" where id = $1::uuid`, subject.id);
      if (owned[0]?.owner !== filter.membershipId) return null;
    }
    const rows = await tx.stateTransition.findMany({
      where: { entityType, entityId: subject.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: first + 1,
      ...(args.after ? { cursor: { id: args.after }, skip: 1 } : {}),
    });
    const memberIds = [...new Set(rows.flatMap((row) => (row.actorType === "member" && row.actorId ? [row.actorId] : [])))];
    const members = await tx.membership.findMany({ where: { id: { in: memberIds } }, select: { id: true, email: true, employees: { select: { fullName: true }, take: 1 }, user: { select: { fullName: true } } } });
    return { rows, names: new Map(members.map((member) => [member.id, member.employees[0]?.fullName ?? member.user?.fullName ?? member.email])) };
  });
  if (!found) return empty;
  const { rows, names } = found;
  const nodes = rows.slice(0, first).map((row) => ({
    id: row.id,
    from: row.fromState,
    event: row.event,
    to: row.toState,
    actor: { type: row.actorType.toUpperCase(), id: row.actorId, name: (row.actorId && names.get(row.actorId)) || (ACTOR_NAMES[row.actorType] ?? row.actorType) },
    reason: row.reason,
    occurredAt: row.occurredAt,
  }));
  return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null }, totalCount: null };
}
