import type { CommandScope } from "@/platform/commands";
import { createLead } from "@/modules/crm/new-lead";
import { newId } from "@/platform/ids";
import { eventBus } from "@/platform/events";
import { aiOff } from "@/modules/ai/availability";
import { CONVERSATION, startTimer, type Effect, type Guard, type RecordRow } from "@/platform/transitions";
import { AI_RUN_REQUESTED, CHAT_SOURCE, MESSAGE_MAX, REOPEN_WINDOW_ELAPSED, REOPEN_WINDOW_HOURS } from "./rules";
import { HOUR_MS } from "@/platform/time/units";

// Guards and effects of the conversation workflow (docs/state-machines.md#conversation), PILOT-B1. The rows are in
// src/platform/transitions/definitions.ts.

/** The status in which a conversation waits for a person. */
export const QUEUED = "human_queued";

/**
 * AI answers when the assistant for customers is switched on, a model is set, it is within its hours and the company has
 * not used its daily cost (PILOT-B3.5). Cost: that of `aiOff`, at most four reads.
 */
export async function aiAvailable(scope: CommandScope): Promise<boolean> {
  return (await aiOff(scope.tx, scope.tenantId, scope.now)) === null;
}

/** The AI agent is switched on and within its hours. */
export const aiOn: Guard = async ({ scope }) =>
  (await aiAvailable(scope)) ? null : { code: "GUARD_FAILED", reason: "ai_off", message: "AI does not answer for this company now." };

/** The conversation was last handled by AI, and AI answers now. */
export const lastWithAi: Guard = async (input) =>
  input.record.handled_by === "ai" ? aiOn(input) : { code: "GUARD_FAILED", reason: "ai_off", message: "A person handled this conversation last." };

/**
 * The 72 hours after the last message and after the last resolve are over. A timer of an earlier resolve does nothing:
 * the conversation may have been resolved again since, without a new message (#75 review).
 * Cost: one read of the last transition to resolved.
 */
export const reopenWindowOver: Guard = async ({ scope, record }) => {
  const last = new Date(record.last_message_at as string | Date).getTime();
  const resolved = await scope.tx.stateTransition.findFirst({
    where: { entityType: CONVERSATION.machine, entityId: String(record.id), toState: "resolved" },
    orderBy: { occurredAt: "desc" },
    select: { occurredAt: true },
  });
  const from = Math.max(last, resolved?.occurredAt.getTime() ?? 0);
  return scope.now.getTime() - from >= REOPEN_WINDOW_HOURS * HOUR_MS
    ? null
    : { code: "GUARD_FAILED", reason: "window_open", message: "The conversation can still be continued." };
};

/** "Waiting" sorts by waiting_since: set when a conversation starts to wait for a person, emptied when it stops. */
export const keepWaitingSince: Effect = async ({ scope, record, to }) => {
  if (to === QUEUED && record.status === QUEUED) return;
  await scope.tx.conversation.update({ where: { id: record.id }, data: { waitingSince: to === QUEUED ? scope.now : null } });
};

/** A customer message or a takeover raises ai_turn, so an older AI run saves nothing. */
export const nextAiTurn: Effect = async ({ scope, record }) => {
  await scope.tx.conversation.update({ where: { id: record.id }, data: { aiTurn: { increment: 1 } } });
};

/**
 * Asks the worker for an answer of AI, with the turn it answers: a later message or a takeover raises ai_turn, and the
 * run of an older turn saves nothing (PILOT-B3.3). Runs after nextAiTurn. Cost: one read of the turn, one event.
 */
export const startAiRun: Effect = async ({ scope, record }) => {
  const { aiTurn } = await scope.tx.conversation.findUniqueOrThrow({ where: { id: String(record.id) }, select: { aiTurn: true } });
  await eventBus().publish(scope.tx, {
    id: newId(),
    type: AI_RUN_REQUESTED,
    tenantId: scope.tenantId,
    occurredAt: scope.now,
    entity: { type: CONVERSATION.machine, id: String(record.id) },
    data: { turn: aiTurn },
  });
};

/** A handoff that is open: nobody accepted it, and the conversation still waits for a person. */
const OPEN_HANDOFF = { acceptedAt: null, closedAt: null };

/** The member who accepts becomes the assignee. The open handoff is accepted by them. */
export const assignMember: Effect = async ({ scope, record }) => {
  const member = scope.actor.type === "member" ? scope.actor.id : null;
  await scope.tx.conversation.update({ where: { id: record.id }, data: { assigneeMembershipId: member, handledBy: "human", aiTurn: { increment: 1 } } });
  await scope.tx.handoff.updateMany({ where: { conversationId: record.id, ...OPEN_HANDOFF }, data: { acceptedBy: member, acceptedAt: scope.now, updatedAt: scope.now } });
};

/** Back to AI: nobody is the assignee. */
export const unassign: Effect = async ({ scope, record }) => {
  await scope.tx.conversation.update({ where: { id: record.id }, data: { assigneeMembershipId: null, handledBy: "ai" } });
};

/** Spam closes the conversation, and later messages of the same visitor are refused. */
export const markSpam: Effect = async ({ scope, record }) => {
  await scope.tx.conversation.update({ where: { id: record.id }, data: { isSpam: true } });
};

/** A resolved conversation is closed after 72 hours without a message. */
export const startReopenWindow: Effect = async ({ scope, record }) => {
  await startTimer(scope, { workflow: CONVERSATION, id: record.id }, REOPEN_WINDOW_ELAPSED, new Date(scope.now.getTime() + REOPEN_WINDOW_HOURS * HOUR_MS));
};

/** The reason of a handoff that a request names, or null. */
const reasonOf = (data: { values?: Record<string, unknown> }): string | null => (typeof data.values?.handoffReason === "string" ? data.values.handoffReason : null);

/** The summary for the person that AI wrote when it handed over, or null (PILOT-B3.5). */
const summaryOf = (data: { values?: Record<string, unknown> }): string | null => {
  const summary = data.values?.handoffSummary;
  return typeof summary === "string" && summary.trim() ? summary.trim().slice(0, MESSAGE_MAX) : null;
};

/** A handover to a person: the handoff with its reason, and the summary of AI or a short text of the conversation. */
export const createHandoff: Effect = async (input) => openHandoff(input.scope, input.record, reasonOf(input.data) ?? "requested", summaryOf(input.data));

/**
 * A first message routed to a person makes no handoff; a visitor who asked for a person before any message does, with
 * the reason `requested`, as the same request later makes one (#105, decided by team in owner's absence).
 */
export const handoffIfAsked: Effect = async (input) => {
  const reason = reasonOf(input.data);
  if (reason) await openHandoff(input.scope, input.record, reason);
};

/**
 * A conversation that stops waiting for a person without anyone accepting, as when it is resolved or marked as spam,
 * closes its open handoff. A later request for a person then makes a new one with its own reason and time (#105).
 */
export const closeHandoff: Effect = async ({ scope, record }) => closeOpenHandoffs(scope, String(record.id));

async function closeOpenHandoffs(scope: CommandScope, conversationId: string): Promise<void> {
  await scope.tx.handoff.updateMany({ where: { conversationId, ...OPEN_HANDOFF }, data: { closedAt: scope.now, updatedAt: scope.now, version: { increment: 1 } } });
}

async function openHandoff(scope: CommandScope, record: RecordRow, reason: string, summary: string | null = null): Promise<void> {
  // Only a conversation that waits for a person has an open handoff. One left open while it did not wait, as by the
  // data step of 20261220010000_handoff_closed that saw no rows under forced row level security (#535), is closed here,
  // so the new request gets its own reason and time.
  if (record.status !== QUEUED) await closeOpenHandoffs(scope, String(record.id));
  if ((await scope.tx.handoff.count({ where: { conversationId: record.id, ...OPEN_HANDOFF } })) > 0) return;
  await scope.tx.handoff.create({
    data: { id: newId(), tenantId: scope.tenantId, conversationId: record.id, reason, summary: summary ?? (await shortText(scope, record)), requestedAt: scope.now, createdAt: scope.now, updatedAt: scope.now },
  });
}

/** The summary, or else the first message of the customer: the need of a lead and the text of a handoff. */
async function shortText(scope: CommandScope, record: { id: unknown; summary?: unknown }): Promise<string> {
  const conversationId = String(record.id);
  if (typeof record.summary === "string" && record.summary.trim()) return record.summary.trim().slice(0, MESSAGE_MAX);
  const first = await scope.tx.message.findFirst({ where: { conversationId, authorType: "customer", isInternal: false }, orderBy: { createdAt: "asc" }, select: { body: true } });
  return (first?.body ?? "").slice(0, MESSAGE_MAX);
}

/** Statuses in which the conversation went to a person: a contact left then makes the lead at once (#105). */
export const WENT_TO_PERSON: ReadonlySet<string> = new Set(["human_queued", "human_active", "resolved"]);

/**
 * A visitor who left a phone or email becomes a lead when the conversation is resolved or handed to a person, or when
 * they leave it after that. One conversation makes at most one lead. Bookings come with PILOT-B3; until then no
 * conversation has one.
 */
export const makeLead: Effect = async ({ scope, record }) => leadFromConversation(scope, String(record.id));

/** The lead of a conversation with a contact, made once, through `createLead` as every lead. AI may name the need. */
export async function leadFromConversation(scope: CommandScope, conversationId: string, need: string | null = null): Promise<void> {
  const conversation = await scope.tx.conversation.findUniqueOrThrow({ where: { id: conversationId } });
  if (!conversation.visitorPhone && !conversation.visitorEmail) return;
  if ((await scope.tx.lead.count({ where: { conversationId: conversation.id } })) > 0) return;
  const source = await chatSource(scope);
  await createLead(scope, {
    conversationId: conversation.id,
    customerId: conversation.customerId,
    sourceId: source.id,
    contactName: conversation.visitorName,
    contactPhone: conversation.visitorPhone,
    contactEmail: conversation.visitorEmail,
    need: need || (await shortText(scope, conversation)) || null,
  });
}

/** The lead source "Website chat". The first widget makes it; a lead from the chat makes it when it is missing. */
export async function chatSource(scope: CommandScope): Promise<{ id: string }> {
  const existing = await scope.tx.leadSource.findFirst({ where: { kind: CHAT_SOURCE.kind }, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (existing) return existing;
  const id = newId();
  await scope.tx.leadSource.create({ data: { id, tenantId: scope.tenantId, name: CHAT_SOURCE.name, kind: CHAT_SOURCE.kind, createdAt: scope.now, updatedAt: scope.now } });
  return { id };
}
