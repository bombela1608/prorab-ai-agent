import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import type { RequestContext } from "@/platform/context";
import { DEMO_SLUG } from "@/platform/demo";
import { withTenant } from "@/platform/tenancy";
import { demoRecordIds } from "./index";

/** True for the current copy of the demo company: a demo company at the address of the demo. Old copies are not. */
export function isCurrentDemo(tenant: { isDemo: boolean; slug: string }): boolean {
  return tenant.isDemo && tenant.slug === DEMO_SLUG;
}

export type DemoRecordIds = Awaited<ReturnType<typeof demoRecordIds>> & { visit: string; customer: string };

/**
 * The ids of the records that the tour opens (PILOT-F11), or null in any company but the current demo copy. Reads only.
 * The visit is the first of the order of the tour, Dina Roy's visit of today in the script, and the customer is that of the order.
 * Cost: one read of the company by its key, then in the demo the four reads by index of demoRecordIds, and two more by
 * index: the visit and the order.
 */
export async function readDemoRecords(context: RequestContext): Promise<DemoRecordIds | null> {
  return withTenant(context.tenantId, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { isDemo: true, slug: true } });
    if (!isCurrentDemo(tenant)) return null;
    const ids = await demoRecordIds(tx);
    const [visit, order] = await Promise.all([
      tx.appointment.findFirstOrThrow({ where: { orderId: ids.order }, orderBy: { startsAt: "asc" }, select: { id: true } }),
      tx.salesOrder.findUniqueOrThrow({ where: { id: ids.order }, select: { customerId: true } }),
    ]);
    return { ...ids, visit: visit.id, customer: order.customerId };
  });
}

export const demoResolvers = {
  demoRecords: (_parent: unknown, _args: unknown, context: GraphQLContext) => readDemoRecords(allowed(context, "self.read")),
};
