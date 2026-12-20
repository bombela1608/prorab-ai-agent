import { Repeater } from "graphql-yoga";
import type { DomainEvent, EventBus } from "@/platform/events";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { liveUpdates } from "@/platform/live";
import { CONVERSATION, CREATED_EVENT } from "@/platform/transitions";
import { MESSAGE_CREATED } from "./commands";
import { readConversation, readMessage } from "./queries";

// conversationUpdated and messageAdded (PILOT-B1): each event of a conversation or a new message tells the open inboxes
// of its company through LiveUpdates, with ids only. The subscription reads the record with the rights of each listener.

/** The topic of conversations in LiveUpdates. */
export const CONVERSATION_TOPIC = "conversations";

const CONVERSATION_TYPE = CONVERSATION.machine;
const MESSAGE_TYPE = "message";

/** The event types of conversations: `conversation.created` and one per event of the workflow. */
export const CONVERSATION_EVENT_TYPES: readonly string[] = [...new Set([CREATED_EVENT, ...CONVERSATION.rows.map((row) => row.event)])].map(
  (event) => `${CONVERSATION.machine}.${event}`,
);

async function announceConversation(event: DomainEvent): Promise<void> {
  await liveUpdates().notify(event.tenantId, CONVERSATION_TOPIC, { type: CONVERSATION_TYPE, id: event.entity.id });
}

/** A new message changes its conversation too: its last message and its order in the inbox. */
async function announceMessage(event: DomainEvent): Promise<void> {
  const conversationId = typeof event.data.conversationId === "string" ? event.data.conversationId : undefined;
  await liveUpdates().notify(event.tenantId, CONVERSATION_TOPIC, { type: MESSAGE_TYPE, id: event.entity.id, ...(conversationId ? { parentId: conversationId } : {}) });
  if (conversationId) await liveUpdates().notify(event.tenantId, CONVERSATION_TOPIC, { type: CONVERSATION_TYPE, id: conversationId });
}

/** Called once by the worker. */
export function registerConversationHandlers(bus: EventBus): void {
  for (const type of CONVERSATION_EVENT_TYPES) bus.on(type, announceConversation);
  bus.on(MESSAGE_CREATED, announceMessage);
}

/** Reads each announced record of one type and pushes those that the reader returns. */
function subscribe<Value>(context: GraphQLContext, type: string, read: (id: string) => Promise<Value | null>, keep: (value: Value) => boolean = () => true): AsyncIterable<Value> {
  const session = allowed(context, "conversation.read");
  return new Repeater<Value>(async (push, stop) => {
    const stopListening = await liveUpdates().listen(session.tenantId, CONVERSATION_TOPIC, (message) => {
      if (message.type !== type) return;
      void read(message.id)
        .then((value) => {
          if (value && keep(value)) void push(value);
        })
        .catch(() => undefined);
    });
    await stop;
    await stopListening();
  });
}

export function subscribeConversationUpdated(_parent: unknown, _args: unknown, context: GraphQLContext) {
  return subscribe(context, CONVERSATION_TYPE, (id) => readConversation(allowed(context, "conversation.read"), id));
}

export function subscribeMessageAdded(_parent: unknown, args: { conversationId: string }, context: GraphQLContext) {
  return subscribe(
    context,
    MESSAGE_TYPE,
    (id) => readMessage(allowed(context, "conversation.read"), id),
    (message) => message.conversationId === args.conversationId,
  );
}
