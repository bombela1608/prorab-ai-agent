import type { Transaction } from "@/platform/db";

// The last activity of a lead (PILOT-F7.D18, #562): the block Follow up of the dashboard lists the open leads without
// activity for some days. A lead is active when a member or a transition changes it, when a note or a task is added to
// it, when one of its tasks is done, and when a message comes in its conversation.

/**
 * Moves the last activity of a lead to `now`. A plain update without a version or a lock of the lead, so a note, task
 * or message never conflicts with someone who edits the lead. Never moves the time back.
 * Cost: one update by the key of lead.
 */
export async function leadActive(tx: Transaction, leadId: string, now: Date): Promise<void> {
  await tx.lead.updateMany({ where: { id: leadId, lastActivityAt: { lt: now } }, data: { lastActivityAt: now } });
}

/**
 * Moves the last activity of the lead of a conversation, if the conversation has one. Cost: one update, found by the
 * unique index of lead on (tenant_id, conversation_id); it writes only when the conversation has a lead.
 */
export async function conversationLeadActive(tx: Transaction, conversationId: string, now: Date): Promise<void> {
  await tx.lead.updateMany({ where: { conversationId, lastActivityAt: { lt: now } }, data: { lastActivityAt: now } });
}
