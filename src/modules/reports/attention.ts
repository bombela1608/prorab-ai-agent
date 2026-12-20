import { waitingConversations } from "@/modules/conversations/attention";
import { disputedPayments, overdueInvoices } from "@/modules/finance/attention";
import { ordersOnHold } from "@/modules/orders/attention";
import { visitsThatNoLongerFit } from "@/modules/schedule/attention";
import type { RequestContext } from "@/platform/context";
import { withTenant } from "@/platform/tenancy";
import { ATTENTION_MAX, type Attention, type AttentionFilter, type AttentionPart } from "./parts";

// "Needs attention" of the dashboard (PILOT-F7). Accepted quotes without a visit join with quotes (PILOT-B4).

/** The kinds in the order of the answer when two records wait since the same moment. */
const PARTS: readonly AttentionPart[] = [waitingConversations, ordersOnHold, visitsThatNoLongerFit, overdueInvoices, disputedPayments];

/**
 * At most ATTENTION_MAX records that wait for someone, the longest waiting first, only from the range of the person.
 * Cost: one transaction, one or two queries per kind the person may read.
 */
export async function readAttention(context: RequestContext, filter: AttentionFilter): Promise<Attention[]> {
  const found = await withTenant(context.tenantId, async (tx) => {
    const all: Attention[] = [];
    for (const part of PARTS) all.push(...(await part(tx, context, filter)));
    return all;
  });
  // A stable sort keeps the order of PARTS for equal times.
  return found.sort((a, b) => a.since.getTime() - b.since.getTime()).slice(0, ATTENTION_MAX);
}
