import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";

// What each module gives to "Needs attention" on the dashboard (PILOT-F7): its records that wait for someone, in the
// range of the person, oldest first. As the parts of the search, each module reads its own tables.

/** Entries in one answer, of all kinds together. */
export const ATTENTION_MAX = 10;
/** An order on hold needs attention after this many days. */
export const ON_HOLD_DAYS = 3;

/** One record that needs attention: why, which, and since when. */
export interface Attention {
  reason: "CONVERSATION_WAITING" | "QUOTE_ACCEPTED" | "ORDER_ON_HOLD" | "VISIT_CONFLICT" | "INVOICE_OVERDUE" | "PAYMENT_DISPUTED";
  subject: { type: string; id: string; label: string };
  since: Date;
}

/** The filter of the dashboard: one location, or all. Parts without a location, such as conversations, ignore it. */
export interface AttentionFilter {
  locationId: string | null;
  /** What the dashboard has read already: the oldest location, which the lists of finance need. */
  known?: { oldest: string | null };
}

/** The part of one module: at most ATTENTION_MAX records, oldest first, and none without the permission to read them. */
export type AttentionPart = (tx: Transaction, context: RequestContext, filter: AttentionFilter) => Promise<Attention[]>;

/** The newest move of each record into `state`, from the history of its status: when it began to wait. */
export async function enteredState(tx: Transaction, machine: string, ids: readonly string[], state: string): Promise<Map<string, Date>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.stateTransition.findMany({
    where: { entityType: machine, entityId: { in: [...ids] }, toState: state },
    select: { entityId: true, occurredAt: true },
    orderBy: { occurredAt: "asc" },
  });
  return new Map(rows.map((row) => [row.entityId, row.occurredAt]));
}

/** Changes of status in one answer of the dashboard's recent activity, of all kinds together (PILOT-F7.D10). */
export const ACTIVITY_DEFAULT = 10;
export const ACTIVITY_MAX = 20;

/**
 * A kind of record in the recent activity, given by the module that owns it: the entity type of its changes in
 * state_transition, the permission that reads it, and the names of those of `ids` that are in the range of the person
 * and the location of the dashboard. A record that is not in the answer is left out.
 */
export interface ActivityKind {
  entityType: string;
  permission: string;
  labels(tx: Transaction, context: RequestContext, filter: AttentionFilter, ids: readonly string[]): Promise<Map<string, string>>;
}
