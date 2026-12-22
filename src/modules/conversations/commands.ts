import { z } from "zod";
import { defineCommand, ok, refused, refusedWith, type CommandResult, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { eventBus } from "@/platform/events";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { CONVERSATION, transition } from "@/platform/transitions";
import { allowedOrigin, isColor, MESSAGE_MAX, newWidgetKey, WEB, WIDGET_GREETING_MAX, WIDGET_NAME_MAX, WIDGETS_PER_COMPANY } from "./rules";
import { chatSource } from "./workflow";
import { customersInRange } from "@/modules/crm";
import { conversationLeadActive } from "@/modules/crm/last-activity";

// Commands of channels, conversations and messages: PILOT-B1 in docs/milestones/pilot/backend.md. Each returns the id of
// its record; the resolver reads it after the change.

const id = z.uuid();
const version = z.number().int().nullish();

/** The event type of a new message. Messages have no workflow, so this is their only event. */
export const MESSAGE_CREATED = "message.created";

const notFound = (what: string): UserError => ({ code: "NOT_FOUND", message: `No ${what} has this id.`, field: ["id"] });
const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });

// ---------------------------------------------------------------------------------------------------------------------
// Widget

const widgetInput = z.object({ name: z.string(), allowedOrigins: z.array(z.string()), greeting: z.string().nullish(), color: z.string().nullish() });

/** The settings of a widget, checked: name, allowed websites, greeting and color. */
function widgetValues(input: z.infer<typeof widgetInput>): { name: string; origins: string[]; settings: { greeting: string | null; color: string | null } } | UserError[] {
  const errors: UserError[] = [];
  const name = input.name.trim();
  if (!name) errors.push(invalid(["input", "name"], "Enter the name.", "required"));
  if (name.length > WIDGET_NAME_MAX) errors.push(invalid(["input", "name"], "The name is too long.", "too_long"));
  const origins: string[] = [];
  input.allowedOrigins.forEach((value, index) => {
    const origin = allowedOrigin(value);
    if (!origin) errors.push(invalid(["input", "allowedOrigins", String(index)], "Enter a website as https://www.example.com."));
    else if (!origins.includes(origin)) origins.push(origin);
  });
  const greeting = input.greeting?.trim() || null;
  if (greeting && greeting.length > WIDGET_GREETING_MAX) errors.push(invalid(["input", "greeting"], "The greeting is too long.", "too_long"));
  const color = input.color?.trim() || null;
  if (color && !isColor(color)) errors.push(invalid(["input", "color"], "Enter a color as #1a73e8."));
  return errors.length > 0 ? errors : { name, origins, settings: { greeting, color } };
}

/**
 * Creates or changes the widget of the company. The first one also gets its key and the lead source "Website chat".
 * A company has one widget in the pilot.
 */
export const saveWidget = defineCommand({
  name: "channel.widget.save",
  permission: "channel.manage",
  input: z.object({ id: id.nullish(), input: widgetInput, version }),
  async run(scope, { id: widgetId, input, version: seen }): Promise<CommandResult<{ id: string }>> {
    const values = widgetValues(input);
    if (Array.isArray(values)) return refused(...values);
    const { tx, tenantId, now } = scope;
    if (widgetId) {
      const widget = await tx.channelAccount.findFirst({ where: { id: widgetId, kind: WEB } });
      if (!widget) return refused(notFound("widget"));
      if (seen != null && seen !== widget.version) return refusedWith({ id: widget.id }, { code: "CONFLICT", reason: "version_old", message: "The widget was changed in the meantime." });
      const settings = { ...((widget.settings ?? {}) as object), ...values.settings };
      await tx.channelAccount.update({ where: { id: widget.id }, data: { name: values.name, allowedOrigins: values.origins, settings, version: { increment: 1 }, updatedAt: now } });
      return ok({ id: widget.id });
    }
    const existing = await tx.channelAccount.findFirst({ where: { kind: WEB }, select: { id: true } });
    if (existing) {
      return refusedWith(existing, { code: "GUARD_FAILED", reason: "too_many", message: "The company already has its widget.", details: { limit: WIDGETS_PER_COMPANY } });
    }
    const createdId = newId();
    await tx.channelAccount.create({
      data: { id: createdId, tenantId, kind: WEB, name: values.name, publicKey: newWidgetKey(), allowedOrigins: values.origins, settings: values.settings, createdAt: now, updatedAt: now },
    });
    await chatSource(scope);
    return ok({ id: createdId });
  },
});

// ---------------------------------------------------------------------------------------------------------------------
// Messages

export interface NewMessage {
  conversationId: string;
  authorType: "customer" | "staff" | "ai" | "system";
  authorId: string | null;
  channel: string;
  body: string;
  isInternal?: boolean;
  clientId?: string | null;
  deliveryState?: string;
}

/**
 * Saves a message and tells the open pages through the event `message.created`. A message for the customer moves
 * last_message_at; an internal note does not.
 */
export async function addMessage(scope: CommandScope, message: NewMessage): Promise<string> {
  const { tx, tenantId, now } = scope;
  const messageId = newId();
  await tx.message.create({
    data: {
      id: messageId,
      tenantId,
      conversationId: message.conversationId,
      authorType: message.authorType,
      authorId: message.authorId,
      channel: message.channel,
      body: message.body,
      isInternal: message.isInternal ?? false,
      clientId: message.clientId ?? null,
      deliveryState: message.deliveryState ?? "pending",
      createdAt: now,
      updatedAt: now,
    },
  });
  // A message in the conversation of a lead is activity of the lead (#562): one more update, which writes only when the
  // conversation has a lead.
  await conversationLeadActive(tx, message.conversationId, now);

  if (!message.isInternal) await tx.conversation.update({ where: { id: message.conversationId }, data: { lastMessageAt: now } });
  await eventBus().publish(tx, {
    id: newId(),
    type: MESSAGE_CREATED,
    tenantId,
    occurredAt: now,
    entity: { type: "message", id: messageId },
    data: { conversationId: message.conversationId, isInternal: message.isInternal ?? false },
  });
  return messageId;
}

/** The text of a message, checked: 1 to 2,000 characters. */
function messageText(body: string): string | UserError {
  const text = body.trim();
  if (!text) return invalid(["body"], "Write the message.", "required");
  if (text.length > MESSAGE_MAX) return invalid(["body"], "The message is too long.", "too_long");
  return text;
}

const memberOf = (scope: CommandScope) => (scope.actor.type === "member" ? scope.actor.id : null);

/** A customer conversation of the company. */
async function conversationFor(scope: CommandScope, conversationId: string) {
  return scope.tx.conversation.findFirst({ where: { id: conversationId, audience: "customer" }, include: { channel: { select: { kind: true } } } });
}

/** The assignee answers the customer. Another member gets CONFLICT with taken_by_other. */
export const sendMessage = defineCommand({
  name: "conversation.message.send",
  permission: "conversation.reply",
  input: z.object({ conversationId: id, body: z.string(), suggestionId: id.nullish() }),
  async run(scope, { conversationId, body }): Promise<CommandResult<{ id: string }>> {
    const text = messageText(body);
    if (typeof text !== "string") return refused(text);
    const conversation = await conversationFor(scope, conversationId);
    if (!conversation) return refused(notFound("conversation"));
    const result = await transition(scope, { workflow: CONVERSATION, id: conversation.id }, "staff_replied");
    if (!result.ok) return refusedWith({ id: conversation.id }, ...result.errors);
    // A message in the website chat is read by the open chat: it is sent when it is saved.
    const channel = conversation.channel?.kind ?? WEB;
    const messageId = await addMessage(scope, { conversationId: conversation.id, authorType: "staff", authorId: memberOf(scope), channel, body: text, deliveryState: channel === WEB ? "sent" : "pending" });
    return ok({ id: messageId });
  },
});

/** A note for the team. It never leaves the staff schema. */
export const addInternalMessage = defineCommand({
  name: "conversation.message.addInternal",
  permission: "conversation.reply",
  input: z.object({ conversationId: id, body: z.string() }),
  async run(scope, { conversationId, body }): Promise<CommandResult<{ id: string }>> {
    const text = messageText(body);
    if (typeof text !== "string") return refused(text);
    const conversation = await conversationFor(scope, conversationId);
    if (!conversation) return refused(notFound("conversation"));
    const messageId = await addMessage(scope, {
      conversationId: conversation.id,
      authorType: "staff",
      authorId: memberOf(scope),
      channel: conversation.channel?.kind ?? WEB,
      body: text,
      isInternal: true,
      deliveryState: "sent",
    });
    return ok({ id: messageId });
  },
});

// ---------------------------------------------------------------------------------------------------------------------
// Conversations

/** A command that sends one event of the workflow to a conversation. */
function conversationEventCommand(name: string, event: string) {
  return defineCommand({
    name,
    permission: "conversation.reply",
    input: z.object({ id, version }),
    async run(scope, input: { id: string; version?: number | null }): Promise<CommandResult<{ id: string }>> {
      const conversation = await conversationFor(scope, input.id);
      if (!conversation) return refused(notFound("conversation"));
      const result = await transition(scope, { workflow: CONVERSATION, id: conversation.id }, event, { version: input.version });
      return result.ok ? ok({ id: conversation.id }) : refusedWith({ id: conversation.id }, ...result.errors);
    },
  });
}

/** The member takes the conversation. Another member can take it over in the same way. */
export const acceptConversation = conversationEventCommand("conversation.accept", "staff_accepted");
export const returnConversationToAi = conversationEventCommand("conversation.returnToAi", "returned_to_ai");
export const resolveConversation = conversationEventCommand("conversation.resolve", "staff_resolved");
export const markConversationSpam = conversationEventCommand("conversation.spam", "marked_spam");

/** Links the conversation to a customer of the company in the range of the member. */
export const linkConversationCustomer = defineCommand({
  name: "conversation.linkCustomer",
  permission: "conversation.reply",
  input: z.object({ id, customerId: id, version }),
  async run(scope, { id: conversationId, customerId, version: seen }): Promise<CommandResult<{ id: string }>> {
    const conversation = await conversationFor(scope, conversationId);
    if (!conversation) return refused(notFound("conversation"));
    if (seen != null && seen !== conversation.version) {
      return refusedWith({ id: conversation.id }, { code: "CONFLICT", reason: "version_old", message: "The conversation was changed in the meantime." });
    }
    // Only a customer that the member may read, in their range, as the list of customers shows it.
    const range = scope.can("customer.read") ? customersInRange(scopeFilter(scope, "customer.read")) : null;
    const customer = range && (await scope.tx.customer.findFirst({ where: { AND: [{ id: customerId, archivedAt: null, mergedIntoId: null }, range] }, select: { id: true } }));
    if (!customer) return refusedWith({ id: conversation.id }, { ...notFound("customer"), field: ["customerId"] });
    await scope.tx.conversation.update({ where: { id: conversation.id }, data: { customerId: customer.id, version: { increment: 1 }, updatedAt: scope.now } });
    // The lead made from this conversation gets the customer too, unless it has one already (#105).
    await scope.tx.lead.updateMany({ where: { conversationId: conversation.id, customerId: null }, data: { customerId: customer.id, version: { increment: 1 }, updatedAt: scope.now } });
    return ok({ id: conversation.id });
  },
});
