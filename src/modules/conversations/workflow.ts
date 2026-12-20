import type { CommandScope } from "@/platform/commands";
import { newId } from "@/platform/ids";
import { lockCurrency } from "@/platform/tenancy";
import { CONVERSATION, created, LEAD, startTimer, type Effect, type Guard, type RecordRow } from "@/platform/transitions";
import { CHAT_SOURCE, MESSAGE_MAX, REOPEN_WINDOW_ELAPSED, REOPEN_WINDOW_HOURS } from "./rules";
import { HOUR_MS } from "@/platform/time/units";

// Guards and effects of the conversation workflow (docs/state-machines.md#conversation), PILOT-B1. The rows are in
// src/platform/transitions/definitions.ts.

/** The status in which a conversation waits for a person. */
export const QUEUED = "human_queued";

/**
 * AI answers from PILOT-B3 on. Until then no AI exists, so `routed` always leads to a person and a conversation cannot
 * be returned to AI.
 */
export async function aiAvailable(): Promise<boolean> {
  return false;
}

/** The AI agent is switched on and within its hours. */
export const aiOn: Guard = async () =>
  (await aiAvailable()) ? null : { code: "GUARD_FAILED", reason: "ai_off", message: "AI does not answer for this company now." };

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

/** The member who accepts becomes the assignee. The open handoff is accepted by them. */
export const assignMember: Effect = async ({ scope, record }) => {
  const member = scope.actor.type === "member" ? scope.actor.id : null;
  await scope.tx.conversation.update({ where: { id: record.id }, data: { assigneeMembershipId: member, handledBy: "human", aiTurn: { increment: 1 } } });
  await scope.tx.handoff.updateMany({ where: { conversationId: record.id, acceptedAt: null }, data: { acceptedBy: member, acceptedAt: scope.now, updatedAt: scope.now } });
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

/** A handover to a person: the handoff with its reason and a short text of the conversation. */
export const createHandoff: Effect = async ({ scope, record, data }) => {
  if ((await scope.tx.handoff.count({ where: { conversationId: record.id, acceptedAt: null } })) > 0) return;
  const reason = typeof data.values?.handoffReason === "string" ? data.values.handoffReason : "requested";
  await scope.tx.handoff.create({
    data: { id: newId(), tenantId: scope.tenantId, conversationId: record.id, reason, summary: await shortText(scope, record), requestedAt: scope.now, createdAt: scope.now, updatedAt: scope.now },
  });
};

/** The summary, or else the first message of the customer: the need of a lead and the text of a handoff. */
async function shortText(scope: CommandScope, record: RecordRow): Promise<string> {
  if (typeof record.summary === "string" && record.summary.trim()) return record.summary.trim().slice(0, MESSAGE_MAX);
  const first = await scope.tx.message.findFirst({ where: { conversationId: record.id, authorType: "customer", isInternal: false }, orderBy: { createdAt: "asc" }, select: { body: true } });
  return (first?.body ?? "").slice(0, MESSAGE_MAX);
}

/**
 * A visitor who left a phone or email becomes a lead when the conversation is resolved or handed to a person. One
 * conversation makes at most one lead. Bookings come with PILOT-B3; until then no conversation has one.
 */
export const makeLead: Effect = async ({ scope, record }) => {
  const conversation = await scope.tx.conversation.findUniqueOrThrow({ where: { id: record.id } });
  if (!conversation.visitorPhone && !conversation.visitorEmail) return;
  if ((await scope.tx.lead.count({ where: { conversationId: conversation.id } })) > 0) return;
  const { tx, tenantId, now } = scope;
  const stage = await tx.pipelineStage.findFirst({ where: { pipeline: { isDefault: true } }, orderBy: { position: "asc" } });
  if (!stage) throw new Error("The company has no default pipeline.");
  const source = (await tx.leadSource.findFirst({ where: { kind: CHAT_SOURCE.kind }, orderBy: { createdAt: "asc" } })) ?? (await chatSource(scope));
  await lockCurrency(tx, tenantId);
  const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } });
  const id = newId();
  await tx.lead.create({
    data: {
      id,
      tenantId,
      conversationId: conversation.id,
      customerId: conversation.customerId,
      sourceId: source.id,
      stageId: stage.id,
      status: LEAD.initial,
      contactName: conversation.visitorName,
      contactPhone: conversation.visitorPhone,
      contactEmail: conversation.visitorEmail,
      need: (await shortText(scope, record)) || null,
      currency,
      createdAt: now,
      updatedAt: now,
    },
  });
  await created(scope, { workflow: LEAD, id });
};

/** The lead source "Website chat". The first widget makes it; a lead from the chat makes it when it is missing. */
export async function chatSource(scope: CommandScope): Promise<{ id: string }> {
  const existing = await scope.tx.leadSource.findFirst({ where: { kind: CHAT_SOURCE.kind }, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (existing) return existing;
  const id = newId();
  await scope.tx.leadSource.create({ data: { id, tenantId: scope.tenantId, name: CHAT_SOURCE.name, kind: CHAT_SOURCE.kind, createdAt: scope.now, updatedAt: scope.now } });
  return { id };
}
