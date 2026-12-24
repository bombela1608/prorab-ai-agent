import { z } from "zod";
import { CRM_NAME_MAX, normalContactEmail, normalPhone } from "@/modules/crm/rules";
import { defineCommand, ok, refused, type CommandResult, type CommandScope } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { CONVERSATION, created, mustTransition, transition, type TransitionData } from "@/platform/transitions";
import { addMessage } from "./commands";
import { MESSAGE_MAX, WEB } from "./rules";
import { leadFromConversation, WENT_TO_PERSON } from "./workflow";

// What a visitor does in the chat of a widget (PILOT-B1): writes, asks for a person, leaves a contact. The widget
// endpoints run these commands after they checked the token; the visitor is known only by the hash of their id.

/** The access value of the widget: no sign-in, as `public` in docs/api/permissions.md. The token names the conversation. */
export const VISITOR_ACCESS = "public";

/** Who acts in the chat: a visitor, never named in history. */
export function visitorContext(tenantId: string, requestId: string, now: Date = new Date()): RequestContext {
  return { tenantId, actor: { type: "visitor", id: null }, requestId, now, can: (permission) => permission === VISITOR_ACCESS };
}

export const visitor = { channelId: z.uuid(), visitorHash: z.string().min(1) };

/** Refused when the visitor was marked as spam: the widget answers 403. */
export const SPAM_REFUSAL: UserError = { code: "FORBIDDEN", reason: "spam", message: "The chat does not accept messages from this visitor." };

/** The widget is not one of this company, or it is switched off: the widget answers 404. */
export const NO_WIDGET: UserError = { code: "NOT_FOUND", message: "No widget has this key." };

/**
 * Commands of one visitor run one after another: two requests at once would both miss the conversation or the message
 * that the other is writing, and store it twice. Cost: one advisory lock, held to the end of the transaction.
 */
export async function oneAtATime(scope: CommandScope, channelId: string, visitorHash: string): Promise<void> {
  await scope.tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${`visitor|${channelId}|${visitorHash}`}, 0))`;
}

/** Why the visitor cannot write in this channel now, or null if they can. */
export async function refusal(scope: CommandScope, channelId: string, visitorHash: string): Promise<UserError | null> {
  if ((await scope.tx.channelAccount.count({ where: { id: channelId, kind: WEB, active: true } })) === 0) return NO_WIDGET;
  return (await isSpam(scope, visitorHash)) ? SPAM_REFUSAL : null;
}

async function isSpam(scope: CommandScope, visitorHash: string): Promise<boolean> {
  return (await scope.tx.conversation.count({ where: { visitorTokenHash: visitorHash, isSpam: true } })) > 0;
}

const CLOSED = "closed";

/** The latest conversation of the visitor in this channel, open or closed. */
async function latestConversation(scope: CommandScope, channelId: string, visitorHash: string) {
  return scope.tx.conversation.findFirst({ where: { channelAccountId: channelId, visitorTokenHash: visitorHash }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
}

/**
 * The open conversation of the visitor. Without one, a new conversation is made and routed. A message after `closed`
 * starts a new conversation with previous_id, and it keeps the customer.
 */
async function openConversation(scope: CommandScope, channelId: string, visitorHash: string): Promise<{ id: string; status: string; isNew: boolean }> {
  const latest = await latestConversation(scope, channelId, visitorHash);
  if (latest && latest.status !== CLOSED) return { id: latest.id, status: latest.status, isNew: false };
  const id = newId();
  await scope.tx.conversation.create({
    data: {
      id,
      tenantId: scope.tenantId,
      channelAccountId: channelId,
      audience: "customer",
      visitorTokenHash: visitorHash,
      customerId: latest?.customerId ?? null,
      visitorName: latest?.visitorName ?? null,
      visitorPhone: latest?.visitorPhone ?? null,
      visitorEmail: latest?.visitorEmail ?? null,
      previousId: latest?.id ?? null,
      lastMessageAt: scope.now,
      createdAt: scope.now,
      updatedAt: scope.now,
    },
  });
  await created(scope, { workflow: CONVERSATION, id });
  return { id, status: CONVERSATION.initial, isNew: true };
}

async function routeIfNew(scope: CommandScope, conversation: { id: string; isNew: boolean }, data: TransitionData = {}) {
  if (conversation.isNew) await mustTransition(scope, { workflow: CONVERSATION, id: conversation.id }, "routed", data);
}

/** The reason of a handoff that the visitor asked for. */
const REQUESTED = { values: { handoffReason: "requested" } };

/**
 * A message of the visitor. Opening the chat stores nothing: the first message creates the conversation. The same
 * client_id again returns the stored message.
 */
export const receiveVisitorMessage = defineCommand({
  name: "conversation.visitor.message",
  permission: VISITOR_ACCESS,
  input: z.object({ ...visitor, clientId: z.uuid(), body: z.string() }),
  async run(scope, input): Promise<CommandResult<{ conversationId: string; messageId: string; repeated: boolean }>> {
    const text = input.body.trim();
    if (!text) return refused({ code: "VALIDATION", reason: "required", message: "Write the message.", field: ["body"] });
    if (text.length > MESSAGE_MAX) return refused({ code: "VALIDATION", reason: "too_long", message: "The message is too long.", field: ["body"] });
    await oneAtATime(scope, input.channelId, input.visitorHash);
    const problem = await refusal(scope, input.channelId, input.visitorHash);
    if (problem) return refused(problem);
    const earlier = await scope.tx.message.findFirst({
      where: { clientId: input.clientId, conversation: { channelAccountId: input.channelId, visitorTokenHash: input.visitorHash } },
      select: { id: true, conversationId: true },
    });
    if (earlier) return ok({ conversationId: earlier.conversationId, messageId: earlier.id, repeated: true });

    const conversation = await openConversation(scope, input.channelId, input.visitorHash);
    // A message of the website chat has reached us when it is saved.
    const messageId = await addMessage(scope, { conversationId: conversation.id, authorType: "customer", authorId: null, channel: WEB, body: text, clientId: input.clientId, deliveryState: "delivered" });
    if (conversation.isNew) await routeIfNew(scope, conversation);
    else await mustTransition(scope, { workflow: CONVERSATION, id: conversation.id }, "customer_message");
    return ok({ conversationId: conversation.id, messageId, repeated: false });
  },
});

/** States in which the visitor already waits for a person or has one: asking again changes nothing. */
const WITH_PERSON = new Set(["human_queued", "human_active"]);

/**
 * The visitor asks for a person, at any time. Before the first message it creates the conversation. With AI, or when
 * resolved, `handoff_required` puts it in the queue. Waiting for a person or with one, nothing changes.
 */
export const requestPerson = defineCommand({
  name: "conversation.visitor.person",
  permission: VISITOR_ACCESS,
  input: z.object(visitor),
  async run(scope, input): Promise<CommandResult<{ conversationId: string }>> {
    await oneAtATime(scope, input.channelId, input.visitorHash);
    const problem = await refusal(scope, input.channelId, input.visitorHash);
    if (problem) return refused(problem);
    const conversation = await openConversation(scope, input.channelId, input.visitorHash);
    // Routed to a person at once, the request makes its handoff on that row (#105).
    await routeIfNew(scope, conversation, REQUESTED);
    const current = await scope.tx.conversation.findUniqueOrThrow({ where: { id: conversation.id }, select: { status: true } });
    if (!WITH_PERSON.has(current.status)) {
      const result = await transition(scope, { workflow: CONVERSATION, id: conversation.id }, "handoff_required", REQUESTED);
      if (!result.ok) return refused(...result.errors);
    }
    return ok({ conversationId: conversation.id });
  },
});

/**
 * The visitor leaves a name, phone or email. The phone is read as a number of the company's country. A form without
 * any of them is refused. Once the conversation went to a person, the contact makes its lead at once; after the last
 * conversation closed, the contact goes to that conversation and makes its lead, and no empty conversation opens
 * (#105, decided by team in owner's absence).
 */
export const saveVisitorContact = defineCommand({
  name: "conversation.visitor.contact",
  permission: VISITOR_ACCESS,
  input: z.object({ ...visitor, name: z.string().nullish(), phone: z.string().nullish(), email: z.string().nullish() }),
  async run(scope, input): Promise<CommandResult<{ conversationId: string }>> {
    await oneAtATime(scope, input.channelId, input.visitorHash);
    const problem = await refusal(scope, input.channelId, input.visitorHash);
    if (problem) return refused(problem);
    const { name, phone, email, errors } = await contactOf(scope, input);
    if (!name && !input.phone?.trim() && !input.email?.trim()) errors.push({ code: "VALIDATION", reason: "required", message: "Leave a name, phone or email.", field: ["phone"] });
    if (errors.length > 0) return refused(...errors);
    const latest = await latestConversation(scope, input.channelId, input.visitorHash);
    const conversation = latest?.status === CLOSED ? { id: latest.id, isNew: false } : await openConversation(scope, input.channelId, input.visitorHash);
    await keepContact(scope, conversation.id, { name, phone, email });
    await routeIfNew(scope, conversation);
    const { status } = await scope.tx.conversation.findUniqueOrThrow({ where: { id: conversation.id }, select: { status: true } });
    if (WENT_TO_PERSON.has(status) || status === CLOSED) await leadFromConversation(scope, conversation.id);
    return ok({ conversationId: conversation.id });
  },
});

/** Name, phone and email as a lead stores them, with the problems of each. Cost: one read of the company's country. */
export async function contactOf(scope: CommandScope, input: { name?: string | null; phone?: string | null; email?: string | null }) {
  const { country } = await scope.tx.tenant.findUniqueOrThrow({ where: { id: scope.tenantId }, select: { country: true } });
  const errors: UserError[] = [];
  const name = input.name?.trim() || null;
  // The name becomes the contact name of a lead, so it keeps the limit of that name.
  if (name && name.length > CRM_NAME_MAX) errors.push({ code: "VALIDATION", reason: "too_long", message: "The name is too long.", field: ["name"] });
  const phone = input.phone?.trim() ? normalPhone(input.phone, country) : null;
  if (input.phone?.trim() && !phone) errors.push({ code: "VALIDATION", reason: "invalid", message: "This is not a phone number.", field: ["phone"] });
  const email = input.email?.trim() ? normalContactEmail(input.email) : null;
  if (input.email?.trim() && !email) errors.push({ code: "VALIDATION", reason: "invalid", message: "This is not an email address.", field: ["email"] });
  return { name, phone, email, errors };
}

/** Keeps the contact on the conversation; a field left empty stays as it was. */
async function keepContact(scope: CommandScope, conversationId: string, contact: { name: string | null; phone: string | null; email: string | null }) {
  await scope.tx.conversation.update({
    where: { id: conversationId },
    data: {
      ...(contact.name ? { visitorName: contact.name } : {}),
      ...(contact.phone ? { visitorPhone: contact.phone } : {}),
      ...(contact.email ? { visitorEmail: contact.email } : {}),
      version: { increment: 1 },
      updatedAt: scope.now,
    },
  });
}

/**
 * `save_request` of AI (PILOT-B3.5): keeps name, phone or email on the conversation and makes its lead with the need
 * that AI wrote, at once, as a request without a booking becomes a lead. A phone or an email is needed, because the
 * company must reach the customer. One conversation makes at most one lead: a second request only keeps the contact.
 * Cost: one read of the company, one update, and those of `leadFromConversation`.
 */
export async function saveAiRequest(
  scope: CommandScope,
  input: { conversationId: string; name: string | null; phone: string | null; email: string | null; need: string | null },
): Promise<{ ok: true } | { ok: false; errors: UserError[] }> {
  const { name, phone, email, errors } = await contactOf(scope, input);
  if (!input.phone && !input.email) errors.push({ code: "VALIDATION", reason: "required", message: "Ask for a phone or email first.", field: ["phone"] });
  if (errors.length > 0) return { ok: false, errors };
  await keepContact(scope, input.conversationId, { name, phone, email });
  await leadFromConversation(scope, input.conversationId, input.need);
  return { ok: true };
}
