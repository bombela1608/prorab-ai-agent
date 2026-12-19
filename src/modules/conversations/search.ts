import { searchDigits } from "@/modules/crm/rules";
import { SEARCH_PER_KIND, type SearchPart } from "@/modules/search/parts";

// The part of conversations with customers in the search (PILOT-B10): by the name, phone or email of the visitor or
// the name of the customer.

export const searchConversations: SearchPart = async (tx, context, text) => {
  if (!context.can("conversation.read")) return [];
  const digits = searchDigits(text);
  const rows = await tx.conversation.findMany({
    where: {
      AND: [
        { audience: "customer" },
        {
          OR: [
            { visitorName: { contains: text, mode: "insensitive" } },
            { visitorEmail: { contains: text.toLowerCase() } },
            ...(digits ? [{ visitorPhone: { contains: digits } }] : []),
            { customer: { displayName: { contains: text, mode: "insensitive" } } },
          ],
        },
      ],
    },
    include: { customer: { select: { displayName: true } } },
    orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
    take: SEARCH_PER_KIND,
  });
  return rows.map((row) => ({
    type: "CONVERSATION",
    id: row.id,
    label: row.visitorName ?? row.customer?.displayName ?? row.visitorPhone ?? row.visitorEmail ?? row.id,
    detail: row.visitorPhone ?? row.visitorEmail ?? null,
    exact: false,
  }));
};
