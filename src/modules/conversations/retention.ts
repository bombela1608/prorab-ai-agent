import { asSystem, withTenant } from "@/platform/tenancy";
import { DAY_MS } from "@/platform/time/units";

// Old conversations and their messages are deleted (PILOT-B1), as "Retention" in docs/data-model.md says.

/** A conversation is kept 3 years after its last message. */
export const CONVERSATION_KEPT_DAYS = 3 * 365;

/** A closed conversation of a visitor without a customer is kept 1 year. */
export const VISITOR_CONVERSATION_KEPT_DAYS = 365;

/**
 * Deletes the conversations past their retention in every company, with their messages and handoffs. A lead keeps its
 * data and loses only the link; a later conversation loses its link to the earlier one. The worker runs it hourly;
 * tests pass one company.
 * Cost per company: one read of the ids, then five statements when there are some.
 */
export async function deleteOldConversations(now: Date, only: { tenantId?: string } = {}): Promise<number> {
  const oldBefore = new Date(now.getTime() - CONVERSATION_KEPT_DAYS * DAY_MS);
  const visitorBefore = new Date(now.getTime() - VISITOR_CONVERSATION_KEPT_DAYS * DAY_MS);
  const companies = await asSystem((tx) => tx.tenant.findMany({ where: only.tenantId ? { id: only.tenantId } : {}, select: { id: true }, orderBy: { id: "asc" } }));
  let deleted = 0;
  for (const company of companies) {
    deleted += await withTenant(company.id, async (tx) => {
      // A closed conversation does not change any more: its updated_at is the time it was closed.
      const old = await tx.conversation.findMany({
        where: { OR: [{ lastMessageAt: { lt: oldBefore } }, { status: "closed", customerId: null, updatedAt: { lt: visitorBefore } }] },
        select: { id: true },
      });
      if (old.length === 0) return 0;
      const ids = old.map((row) => row.id);
      await tx.lead.updateMany({ where: { conversationId: { in: ids } }, data: { conversationId: null } });
      await tx.conversation.updateMany({ where: { previousId: { in: ids } }, data: { previousId: null } });
      await tx.handoff.deleteMany({ where: { conversationId: { in: ids } } });
      await tx.message.deleteMany({ where: { conversationId: { in: ids } } });
      return (await tx.conversation.deleteMany({ where: { id: { in: ids } } })).count;
    });
  }
  return deleted;
}
