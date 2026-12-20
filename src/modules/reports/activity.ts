import { leadActivity } from "@/modules/crm/activity";
import { TIMELINE_SHOWN, transitionEntry, type TimelineEntry } from "@/modules/crm";
import { invoiceActivity, paymentActivity } from "@/modules/finance/activity";
import { orderActivity } from "@/modules/orders/activity";
import { memberNames } from "@/modules/team/queries";
import type { RequestContext } from "@/platform/context";
import { withTenant } from "@/platform/tenancy";
import { actorName } from "@/platform/transitions/history";
import { ACTIVITY_DEFAULT, ACTIVITY_MAX, type ActivityKind, type AttentionFilter } from "./parts";

// The recent activity of the dashboard (PILOT-F7.D10): the newest changes of status of leads, orders, invoices and
// payments, worded as on the timeline of a customer.

const KINDS: readonly ActivityKind[] = [leadActivity, orderActivity, invoiceActivity, paymentActivity];

/**
 * Changes read for each kind per change asked. Changes of records outside the range of the person are dropped after
 * the read, so a person with a narrow range may get fewer than asked while older ones in range exist.
 */
export const ACTIVITY_OVERREAD = 3;

/**
 * At most `first` changes (ACTIVITY_DEFAULT, at most ACTIVITY_MAX), newest first. The person needs history.read, and
 * sees only the kinds they may read and the records in their range and the location of the dashboard.
 * Cost: one transaction; per kind the person may read, one read of state_transition and one of the records; then one of
 * the names of the members who acted.
 */
export async function readRecentActivity(context: RequestContext, filter: AttentionFilter, first: number | null | undefined): Promise<TimelineEntry[]> {
  if (!context.can("history.read")) return [];
  const take = Math.min(Math.max(first ?? ACTIVITY_DEFAULT, 1), ACTIVITY_MAX);
  const kinds = KINDS.filter((kind) => context.can(kind.permission));
  return withTenant(context.tenantId, async (tx) => {
    const found: { row: Awaited<ReturnType<typeof tx.stateTransition.findMany>>[number]; label: string }[] = [];
    for (const kind of kinds) {
      const shown = TIMELINE_SHOWN[kind.entityType as keyof typeof TIMELINE_SHOWN] ?? {};
      const rows = await tx.stateTransition.findMany({
        where: { entityType: kind.entityType, ...shown },
        orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
        take: take * ACTIVITY_OVERREAD,
      });
      const labels = await kind.labels(tx, context, filter, [...new Set(rows.map((row) => row.entityId))]);
      for (const row of rows) {
        const label = labels.get(row.entityId);
        if (label !== undefined) found.push({ row, label });
      }
    }
    const newest = found.sort((a, b) => b.row.occurredAt.getTime() - a.row.occurredAt.getTime() || (a.row.id < b.row.id ? 1 : -1)).slice(0, take);
    const names = await memberNames(tx, newest.map(({ row }) => row.actorId));
    return newest.map(({ row, label }) =>
      transitionEntry(row, label, { type: row.actorType.toUpperCase(), id: row.actorId, name: (row.actorId && names.get(row.actorId)) || actorName(row.actorType) }),
    );
  });
}
