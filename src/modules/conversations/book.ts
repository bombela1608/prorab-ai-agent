import { z } from "zod";
import { defineCommand, ok, refused, type CommandResult, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { CONVERSATION, mustTransition } from "@/platform/transitions";
import { addMessage } from "./commands";
import { BOOKING_KIND, cardState, PROPOSAL_KIND, type ProposalCard } from "./proposal";
import { WEB } from "./rules";
import { contactOf, oneAtATime, refusal, visitor, VISITOR_ACCESS } from "./visitor";
// After ./visitor: orders reach the notifications, which read the widget, which reads the visitor commands.
import { bookOnline } from "@/modules/orders/book-online";

// The button of a booking card (PILOT-B3.6), apart from the other visitor commands so that they do not load orders.

/** No card of this visitor has this id. */
export const NO_PROPOSAL: UserError = { code: "NOT_FOUND", message: "No card has this id.", field: ["id"] };
/** The card's hold or start is over, or a newer card replaced it. */
export const PROPOSAL_EXPIRED: UserError = { code: "CONFLICT", reason: "expired", message: "This card is no longer open. Ask for another time." };
/** Statuses in which a booking ends the conversation: AI has it (PILOT-B3). */
const WITH_AI: ReadonlySet<string> = new Set(["ai_active", "waiting_customer"]);

/**
 * The button of a card (PILOT-B3.6): books exactly what it shows through `bookOnline`, with the name and phone of the
 * visitor. A second press, also from another window, answers with the same booking: the card is locked and read
 * booked. A time that is gone marks the card expired. The booking adds its card to the conversation and, while AI has
 * the conversation, resolves it with `goal_completed`; with a person, or waiting for one, the status stays.
 * Cost: the lock of the visitor and of the card, two reads, the cost of `bookOnline`, the update of the card, one message.
 */
export const confirmProposal = defineCommand({
  name: "conversation.visitor.book",
  permission: VISITOR_ACCESS,
  input: z.object({ ...visitor, proposalId: z.uuid(), name: z.string().nullish(), phone: z.string().nullish(), email: z.string().nullish() }),
  async run(scope, input): Promise<CommandResult<{ messageId: string }>> {
    await oneAtATime(scope, input.channelId, input.visitorHash);
    const problem = await refusal(scope, input.channelId, input.visitorHash);
    if (problem) return refused(problem);
    await scope.tx.$executeRaw`select 1 from message where id = ${input.proposalId}::uuid for update`;
    const message = await scope.tx.message.findFirst({
      where: { id: input.proposalId, kind: PROPOSAL_KIND, conversation: { channelAccountId: input.channelId, visitorTokenHash: input.visitorHash } },
      include: { conversation: true },
    });
    if (!message) return refused(NO_PROPOSAL);
    const card = message.data as unknown as ProposalCard;
    if (card.state === "booked" && card.bookingMessageId) return ok({ messageId: card.bookingMessageId });
    if (cardState(card, scope.now) !== "open") return refused(PROPOSAL_EXPIRED);

    const conversation = message.conversation;
    const { name, phone, email, errors } = await contactOf(scope, { name: input.name || conversation.visitorName, phone: input.phone || conversation.visitorPhone, email: input.email || conversation.visitorEmail });
    if (!name) errors.push({ code: "VALIDATION", reason: "required", message: "Enter your name.", field: ["name"] });
    if (!phone && !input.phone?.trim()) errors.push({ code: "VALIDATION", reason: "required", message: "Enter your phone.", field: ["phone"] });
    if (errors.length > 0) return refused(...errors);

    // A contact is verified by the code of PILOT-B8 in this conversation, which sets customer_verified_at.
    const verifiedCustomerId = conversation.customerVerifiedAt && conversation.customerId ? conversation.customerId : null;
    const booked = await bookOnline(scope, {
      catalogItemIds: card.catalogItemIds,
      startsAt: new Date(card.startsAt),
      endsAt: new Date(card.endsAt),
      kind: card.kind,
      locationId: card.locationId,
      employeeId: card.employeeId,
      appointmentId: card.appointmentId,
      conversationId: conversation.id,
      address: card.addressParts,
      total: BigInt(card.price.amount),
      customer: { verifiedCustomerId, name: name!, phone: phone!, email },
    });
    await scope.tx.conversation.update({
      where: { id: conversation.id },
      data: { visitorName: name, visitorPhone: phone, ...(email ? { visitorEmail: email } : {}), customerId: booked.customerId, version: { increment: 1 }, updatedAt: scope.now },
    });
    const bookingCard: ProposalCard = { ...card, state: "booked", orderId: booked.orderId, orderNumber: booked.number, holdExpiresAt: null };
    const bookingMessageId = await addMessage(scope, { conversationId: conversation.id, authorType: "system", authorId: null, channel: WEB, body: "", kind: BOOKING_KIND, data: { ...bookingCard, proposalId: message.id }, deliveryState: "delivered" });
    await scope.tx.message.update({ where: { id: message.id }, data: { data: { ...bookingCard, bookingMessageId } as object, updatedAt: scope.now } });
    if (WITH_AI.has(conversation.status)) await mustTransition(scope, { workflow: CONVERSATION, id: conversation.id }, "goal_completed");
    return ok({ messageId: bookingMessageId });
  },
});

/** The time of a card is gone: the card reads expired from now on. Runs after a refused booking, in its own transaction. */
export async function expireProposal(scope: CommandScope, proposalId: string): Promise<void> {
  const message = await scope.tx.message.findFirst({ where: { id: proposalId, kind: PROPOSAL_KIND } });
  const card = message?.data as unknown as ProposalCard | undefined;
  if (message && card?.state === "open") await scope.tx.message.update({ where: { id: message.id }, data: { data: { ...card, state: "expired" } as object, updatedAt: scope.now } });
}
