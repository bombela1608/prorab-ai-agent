import { ATTENTION_MAX, type AttentionPart } from "@/modules/reports/parts";

// The part of conversations in "Needs attention" (PILOT-F7): customer conversations that wait for a person, as the
// Waiting tab of the inbox lists them, since they began to wait.

export const waitingConversations: AttentionPart = async (tx, context) => {
  if (!context.can("conversation.read")) return [];
  const rows = await tx.conversation.findMany({
    where: { audience: "customer", status: "human_queued" },
    include: { customer: { select: { displayName: true } } },
    orderBy: [{ waitingSince: { sort: "asc", nulls: "last" } }, { lastMessageAt: "asc" }, { id: "asc" }],
    take: ATTENTION_MAX,
  });
  return rows.map((row) => ({
    reason: "CONVERSATION_WAITING",
    subject: { type: "CONVERSATION", id: row.id, label: row.visitorName ?? row.customer?.displayName ?? row.visitorPhone ?? row.visitorEmail ?? row.id },
    since: row.waitingSince ?? row.lastMessageAt,
  }));
};
