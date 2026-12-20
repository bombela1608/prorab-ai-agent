import { describe, expect, it, vi } from "vitest";
import type { DomainEvent, EventBus, EventHandler } from "@/platform/events";
import type { GraphQLContext } from "@/platform/graphql/context";
import { liveUpdates, type LiveMessage } from "@/platform/live";
import { MESSAGE_CREATED } from "./commands";
import { CONVERSATION_TOPIC, registerConversationHandlers, subscribeMessageAdded } from "./live";

// #105: a note of a new message names its conversation, so a subscriber to one conversation skips the messages of the
// others without reading them. Twenty open tabs and 100 messages would otherwise make 2,000 reads.

process.env.LIVE_ADAPTER = "fake";

const reads = vi.hoisted(() => [] as string[]);
vi.mock("./queries", () => ({
  readConversation: async () => null,
  readMessage: async (_context: unknown, id: string) => {
    reads.push(id);
    return { id, conversationId: id.startsWith("a") ? "conversation-a" : "conversation-b" };
  },
}));

const TENANT = "00000000-0000-4000-8000-000000000105";
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("live notes of messages", () => {
  it("name the conversation of the message", async () => {
    const handlers = new Map<string, EventHandler[]>();
    const bus = { on: (type: string, handler: EventHandler) => void handlers.set(type, [...(handlers.get(type) ?? []), handler]) } as unknown as EventBus;
    registerConversationHandlers(bus);
    const heard: LiveMessage[] = [];
    const stop = await liveUpdates().listen(TENANT, CONVERSATION_TOPIC, (message) => heard.push(message));
    const event: DomainEvent = { id: "e1", type: MESSAGE_CREATED, tenantId: TENANT, occurredAt: new Date(), entity: { type: "message", id: "m1" }, data: { conversationId: "conversation-a" } };
    for (const handler of handlers.get(MESSAGE_CREATED) ?? []) await handler(event);
    await stop();
    expect(heard).toContainEqual({ type: "message", id: "m1", parentId: "conversation-a" });
  });

  it("of another conversation are skipped before any read; a note without its conversation is still read", async () => {
    reads.length = 0;
    const context = { session: { tenantId: TENANT, can: () => true } } as unknown as GraphQLContext;
    const stream = subscribeMessageAdded(null, { conversationId: "conversation-a" }, context)[Symbol.asyncIterator]();
    const first = stream.next();
    await settle();
    await liveUpdates().notify(TENANT, CONVERSATION_TOPIC, { type: "message", id: "b1", parentId: "conversation-b" });
    await liveUpdates().notify(TENANT, CONVERSATION_TOPIC, { type: "message", id: "b2" });
    await liveUpdates().notify(TENANT, CONVERSATION_TOPIC, { type: "message", id: "a1", parentId: "conversation-a" });
    expect((await first).value).toMatchObject({ id: "a1" });
    await stream.return?.();
    expect(reads).toEqual(["b2", "a1"]);
  });
});
