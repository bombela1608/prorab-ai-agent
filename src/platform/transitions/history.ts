import { AppError } from "@/platform/errors";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { isUuid } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";

// The operation `history`: the status changes of one record, newest first.

/** Largest page of history. See "Order of lists" in docs/api/README.md#graphql-conventions. */
export const HISTORY_MAX_PAGE = 100;

/**
 * Name of the actor until MVP-B4 links members to their names. The page shows its own text for the type; this value is
 * for API users only.
 */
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
 * Resolver of `history`. Cost: one query of state_transition by its index (tenant_id, entity_type, entity_id, created_at).
 * The own scope of specialists follows with the records they are assigned to, in MVP-B6 and MVP-B7.
 */
export async function history(_parent: unknown, args: Args, context: GraphQLContext) {
  const session = allowed(context, "history.read");
  const { subject } = args;
  if (!isUuid(subject.id)) throw new AppError("VALIDATION", "The id of the subject is not valid.");
  if (args.after != null && !isUuid(args.after)) throw new AppError("VALIDATION", "The cursor is not valid.");
  const first = Math.min(Math.max(args.first ?? HISTORY_MAX_PAGE, 1), HISTORY_MAX_PAGE);
  const rows = await withTenant(session.tenantId, (tx) =>
    tx.stateTransition.findMany({
      where: { entityType: subject.type.toLowerCase(), entityId: subject.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: first + 1,
      ...(args.after ? { cursor: { id: args.after }, skip: 1 } : {}),
    }),
  );
  const nodes = rows.slice(0, first).map((row) => ({
    id: row.id,
    from: row.fromState,
    event: row.event,
    to: row.toState,
    actor: { type: row.actorType.toUpperCase(), id: row.actorId, name: ACTOR_NAMES[row.actorType] ?? row.actorType },
    reason: row.reason,
    occurredAt: row.occurredAt,
  }));
  return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null }, totalCount: null };
}
