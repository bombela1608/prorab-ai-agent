import type { ActivityKind } from "@/modules/reports/parts";
import { scopeFilter } from "@/platform/permissions";
import { leadsInRange } from "./queries";

// The part of leads in the recent activity of the dashboard (PILOT-F7.D10). A lead has no location, so the location of
// the dashboard does not filter it, as for its new leads.

export const leadActivity: ActivityKind = {
  entityType: "lead",
  permission: "lead.read",
  async labels(tx, context, _filter, ids) {
    const rows = await tx.lead.findMany({
      where: { AND: [{ id: { in: [...ids] } }, leadsInRange(scopeFilter(context, "lead.read"))] },
      select: { id: true, contactName: true, contactPhone: true, contactEmail: true, customer: { select: { displayName: true } } },
    });
    return new Map(rows.map((row) => [row.id, row.contactName ?? row.customer?.displayName ?? row.contactPhone ?? row.contactEmail ?? row.id]));
  },
};
