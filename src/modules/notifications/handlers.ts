import { CONVERSATION_EVENT_TYPES } from "@/modules/conversations/live";
import { CHAT_SPIKE_EVENT } from "@/modules/conversations/widget";
import { QUEUED } from "@/modules/conversations/workflow";
import type { RequestContext } from "@/platform/context";
import type { DomainEvent, EventBus } from "@/platform/events";
import { liveUpdates } from "@/platform/live";
import { CREATED_EVENT, KNOWLEDGE_DOCUMENT_VERSION, LEAD } from "@/platform/transitions";
import { withTenant } from "@/platform/tenancy";
import { t } from "@/ui/messages";
import { notificationTopic } from "./live";
import { NOTIFICATION_CREATED, notify, withdrawEmails } from "./notify";
import { KNOWLEDGE_SUBJECT } from "./subjects";

// The topics of the chat (PILOT-B1, B10), told from the events of the worker. Delivery is at least once, so each notice
// has a cause that the same event gives again: the transition, the lead, or the event itself.

/** The event of a new lead. A lead of the chat names its conversation. */
export const LEAD_CREATED = `${LEAD.machine}.${CREATED_EVENT}`;

/** The context of a notice of the worker: the system acts, so no member is left out as the actor. */
const systemContext = (event: DomainEvent): RequestContext => ({ tenantId: event.tenantId, actor: { type: "system", id: null }, requestId: event.id, now: new Date(), can: () => true });

/**
 * conversation_waiting when a conversation starts to wait for a person, if it still waits when the event is handled.
 * When it stops waiting, as when a person takes it, it is resolved or closed, its email that is not due yet is withdrawn.
 */
export async function tellConversationWaiting(event: DomainEvent): Promise<void> {
  const { from, to } = event.data as { from?: string; to?: string; eventId?: string };
  const starts = to === QUEUED && from !== QUEUED;
  const stops = from === QUEUED && to !== QUEUED;
  if (!starts && !stops) return;
  const context = systemContext(event);
  await withTenant(event.tenantId, async (tx) => {
    if (stops) {
      await withdrawEmails(tx, context.now, "conversation_waiting", event.entity.id);
      return;
    }
    const conversation = await tx.conversation.findUnique({ where: { id: event.entity.id }, select: { status: true, visitorName: true, customer: { select: { displayName: true } } } });
    if (conversation?.status !== QUEUED) return;
    const name = conversation.customer?.displayName ?? conversation.visitorName ?? t("notifications.visitor");
    await notify(tx, context, {
      topic: "conversation_waiting",
      subject: { type: "conversation", id: event.entity.id, label: name },
      cause: `${event.entity.id}:${String(event.data.eventId ?? event.id)}`,
      values: { name },
    });
  });
}

/** lead_new when the chat makes a lead. A lead that a member makes has no conversation and tells no one. */
export async function tellLeadNew(event: DomainEvent): Promise<void> {
  const context = systemContext(event);
  await withTenant(event.tenantId, async (tx) => {
    const lead = await tx.lead.findUnique({ where: { id: event.entity.id }, select: { conversationId: true, contactName: true, contactPhone: true, contactEmail: true } });
    if (!lead?.conversationId) return;
    const name = lead.contactName ?? lead.contactPhone ?? lead.contactEmail ?? t("notifications.visitor");
    await notify(tx, context, { topic: "lead_new", subject: { type: "lead", id: event.entity.id, label: name }, cause: event.entity.id, values: { name } });
  });
}

/** chat_spike to the owners. The widget sends its event once per hourly window of the company. */
export async function tellChatSpike(event: DomainEvent): Promise<void> {
  const context = systemContext(event);
  await withTenant(event.tenantId, (tx) => notify(tx, context, { topic: "chat_spike", subject: null, cause: event.id }));
}

/** The events after which a knowledge document version is `failed`: its file failed the check, or it could not be read. */
export const KNOWLEDGE_FAILED_EVENTS = ["scan_failed", "indexing_failed"].map((name) => `${KNOWLEDGE_DOCUMENT_VERSION.machine}.${name}`);

/** The status of a version that failed (docs/state-machines.md#knowledge-document-version). */
const VERSION_FAILED = "failed";

/**
 * knowledge_failed to the person who uploaded the version (PILOT-B2, B10), if it is still `failed` when the event is
 * handled: a version read again meanwhile tells no one. Each failure of a version is its own cause, so a version that
 * fails again after a retry tells again.
 */
export async function tellKnowledgeFailed(event: DomainEvent): Promise<void> {
  const context = systemContext(event);
  await withTenant(event.tenantId, async (tx) => {
    const version = await tx.knowledgeDocumentVersion.findUnique({
      where: { id: event.entity.id },
      select: { status: true, documentId: true, uploadedBy: true, document: { select: { title: true } } },
    });
    if (version?.status !== VERSION_FAILED) return;
    const name = version.document.title;
    await notify(tx, context, {
      topic: "knowledge_failed",
      subject: { type: KNOWLEDGE_SUBJECT, id: version.documentId, label: name },
      cause: `${event.entity.id}:${String(event.data.eventId ?? event.id)}`,
      values: { name },
      to: [version.uploadedBy],
    });
  });
}

/** Tells the open pages of each member of new notices, with ids only. notificationReceived reads them. */
export async function announceNotifications(event: DomainEvent): Promise<void> {
  const notices = (event.data.notices ?? []) as { id: string; membershipId: string }[];
  for (const notice of notices) await liveUpdates().notify(event.tenantId, notificationTopic(notice.membershipId), { type: "notification", id: notice.id });
}

/** Called once by the worker. */
export function registerNotificationHandlers(bus: EventBus): void {
  bus.on(NOTIFICATION_CREATED, announceNotifications);
  for (const type of CONVERSATION_EVENT_TYPES) bus.on(type, tellConversationWaiting);
  bus.on(LEAD_CREATED, tellLeadNew);
  bus.on(CHAT_SPIKE_EVENT, tellChatSpike);
  for (const type of KNOWLEDGE_FAILED_EVENTS) bus.on(type, tellKnowledgeFailed);
}
