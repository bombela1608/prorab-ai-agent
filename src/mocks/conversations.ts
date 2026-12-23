import { Repeater } from "graphql-yoga";
import type { GraphQLFieldResolver } from "graphql";
import type { GraphQLContext } from "@/platform/graphql/context";
import type { RequestContext } from "@/platform/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import type { LiveUpdates } from "@/platform/live";
import { eventsFrom, pilotMachines } from "@/platform/transitions/table";
import { STAFF_EVENTS } from "@/modules/conversations/rules";
import type { MockActor } from "./leads";
import type { MockRecord, Store } from "./store";
import { MINUTE_MS } from "@/platform/time/units";

// The mock of the conversations of PILOT-B1, for the inbox of PILOT-F2. It keeps the rules that the inbox shows: only
// the assignee answers, another member gets CONFLICT with taken_by_other; taking over from AI drops the answer it is
// writing; returning to AI is refused while no AI answers (PILOT-B3); a note stays with the team.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

/** The topic of conversations in LiveUpdates, as src/modules/conversations/live.ts names it. */
export const CONVERSATION_TOPIC = "conversations";

/**
 * The events a person can send on a conversation now, as src/modules/conversations/queries.ts gives them: the staff
 * events of its status in the pilot workflow, for a member with conversation.reply. The workflows of the MVP that the
 * rest of the mock follows have no conversation, so without this the inbox offered no action (#271).
 */
export function conversationEvents(status: string, session: RequestContext | null): string[] {
  const machine = pilotMachines().get("conversation");
  if (!machine || !session?.can("conversation.reply")) return [];
  return eventsFrom(machine, status.toLowerCase()).filter((event) => STAFF_EVENTS.has(event));
}

export interface ConversationDeps {
  storeOf: (tenantId: string) => Store;
  connection: (typename: string, records: MockRecord[], args: Args) => unknown;
  actorOf: (context: GraphQLContext) => MockActor;
  live: () => LiveUpdates;
}

const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE_MS).toISOString();
const ref = (type: string, id: string) => ({ __ref: type, id });

/** The colleague who has one example conversation, so the inbox shows "Take over from Sam". */
export const MOCK_COLLEAGUE = { __typename: "Membership", id: "01960000-0000-7000-8000-00000000c0b5", name: "Sam Ortiz" };

const WEB_CHANNEL = "01960000-0000-7000-8000-00000000c4a1";
const EMAIL_CHANNEL = "01960000-0000-7000-8000-00000000c4a2";

/** Ids of the example conversations, so tests and e2e specs can open them. */
export const MOCK_CONVERSATIONS = {
  waiting: "01960000-0000-7000-8000-00000000c001",
  withAi: "01960000-0000-7000-8000-00000000c002",
  colleague: "01960000-0000-7000-8000-00000000c003",
  resolved: "01960000-0000-7000-8000-00000000c004",
} as const;

function channel(id: string, kind: "WEB" | "EMAIL", name: string): MockRecord {
  return { __typename: "ChannelAccount", id, createdAt: ago(60 * 24 * 30), updatedAt: ago(60 * 24 * 30), version: 1, kind, name, active: true, registration: "NONE", missing: [] } as MockRecord;
}

function message(conversationId: string, minutesAgo: number, author: { type: string; id: string | null; name: string }, body: string, extra: Partial<MockRecord> = {}): MockRecord {
  const at = ago(minutesAgo);
  return {
    __typename: "Message",
    id: newId(),
    createdAt: at,
    updatedAt: at,
    version: 1,
    conversationId,
    author: { __typename: "Actor", ...author },
    body,
    kind: "TEXT",
    data: null,
    channel: "WEB",
    isInternal: false,
    delivery: "DELIVERED",
    deliveryError: null,
    run: null,
    ...extra,
  } as MockRecord;
}

/** The kinds of example conversation: waiting for a person, with AI, with a colleague, resolved by email. */
export type MockConversationKind = keyof typeof MOCK_CONVERSATIONS;

const VISITOR = { type: "VISITOR", id: null, name: "Visitor" };
const AI = { type: "AI", id: null, name: "AI" };
const SAM = { type: "MEMBER", id: MOCK_COLLEAGUE.id, name: MOCK_COLLEAGUE.name };

function conversation(id: string, fields: Partial<MockRecord>): MockRecord {
  return {
    __typename: "Conversation",
    id,
    createdAt: ago(30),
    updatedAt: ago(1),
    version: 1,
    channel: ref("ChannelAccount", WEB_CHANNEL),
    allowedEvents: [],
    customer: null,
    visitorName: null,
    visitorPhone: null,
    visitorEmail: null,
    senderUnverified: false,
    waitingSince: null,
    assignee: null,
    intent: null,
    summary: null,
    lastMessageAt: ago(1),
    handoff: null,
    previous: null,
    lead: null,
    orders: [],
    ...fields,
  } as MockRecord;
}

/** One example conversation of a kind with its messages. `customerId` links the waiting and the resolved one. */
function example(kind: MockConversationKind, id: string, customerId: string | null): { conversation: MockRecord; messages: MockRecord[] } {
  const customer = customerId ? ref("Customer", customerId) : null;
  switch (kind) {
    case "waiting":
      return {
        conversation: conversation(id, { status: "HUMAN_QUEUED", customer, visitorName: "Maria Perez", waitingSince: ago(1), intent: "Move a visit", summary: "Wants to move the visit to Friday. Asked for a person." }),
        messages: [
          message(id, 4, VISITOR, "Can I move my visit to Friday?"),
          message(id, 3, AI, "I can offer Friday 9:00 or 14:00. Which one?"),
          message(id, 1, VISITOR, "I want to talk to a person"),
        ],
      };
    case "withAi":
      return {
        conversation: conversation(id, { status: "AI_ACTIVE", intent: "Price of a drain cleaning", lastMessageAt: ago(3) }),
        messages: [message(id, 4, VISITOR, "How much is a drain cleaning?"), message(id, 3, AI, "A drain cleaning starts from $140. Shall I find a time?")],
      };
    case "colleague":
      return {
        conversation: conversation(id, {
          status: "HUMAN_ACTIVE",
          visitorName: "Owen Brooks",
          visitorPhone: "+1 415 555 0142",
          assignee: MOCK_COLLEAGUE,
          intent: "Leaking boiler",
          summary: "Boiler leaks since the morning. Sam is finding a time.",
          lastMessageAt: ago(6),
        }),
        messages: [
          message(id, 8, VISITOR, "My boiler is leaking since the morning."),
          message(id, 7, SAM, "Hi Owen, Sam here. Is the water still running?"),
          message(id, 6, SAM, "Dina can come at 16:00.", { isInternal: true }),
        ],
      };
    case "resolved":
      return {
        conversation: conversation(id, {
          status: "RESOLVED",
          channel: ref("ChannelAccount", EMAIL_CHANNEL),
          customer,
          visitorEmail: "office@hillcafe.example",
          intent: "Invoice copy",
          summary: "Asked for a copy of the last invoice. Sent.",
          lastMessageAt: ago(60 * 26),
        }),
        messages: [
          message(id, 60 * 27, VISITOR, "Could you send us the last invoice again?", { channel: "EMAIL" }),
          message(id, 60 * 26, SAM, "Here it is: INV-1042.", { channel: "EMAIL", delivery: "FAILED", deliveryError: "The mailbox is full." }),
        ],
      };
  }
}

/** The example conversations of alpha: one waiting, one with AI, one with a colleague, one resolved by email. */
export function conversationRecords(customers: MockRecord[]): Record<string, MockRecord[]> {
  const [maria, cafe] = customers;
  const examples = [
    example("waiting", MOCK_CONVERSATIONS.waiting, maria?.id ?? null),
    example("withAi", MOCK_CONVERSATIONS.withAi, null),
    example("colleague", MOCK_CONVERSATIONS.colleague, null),
    example("resolved", MOCK_CONVERSATIONS.resolved, cafe?.id ?? null),
  ];
  return {
    // The widget of alpha (PILOT-F3.3): its key is the mock key that the chat answers, and it was seen on a website lately.
    ChannelAccount: [
      { ...channel(WEB_CHANNEL, "WEB", "Website"), publicKey: "wk_mock", allowedOrigins: ["https://www.alpha-plumbing.example"], greeting: null, color: null, lastSeenAt: ago(90) },
      channel(EMAIL_CHANNEL, "EMAIL", "Email"),
    ],
    Conversation: examples.map((entry) => entry.conversation),
    Message: examples.flatMap((entry) => entry.messages),
  };
}

/**
 * More conversations of the demo company (PILOT-B11), so its inbox is full: answered ones of other customers, and one
 * more that waits for a person. Only the demo company has them, so the specs of alpha keep their four.
 */
export function demoConversationRecords(customers: MockRecord[]): Record<string, MockRecord[]> {
  const kinds: MockConversationKind[] = ["resolved", "resolved", "colleague", "resolved", "waiting", "withAi", "resolved"];
  const examples = kinds.map((kind, index) => example(kind, newId(), customers[index + 2]?.id ?? null));
  return { Conversation: examples.map((entry) => entry.conversation), Message: examples.flatMap((entry) => entry.messages) };
}

/** A new conversation of a kind, for an e2e spec that changes it, so specs never share one. Returns its id. */
export function addMockConversation(store: Store, kind: MockConversationKind): string {
  const { conversation: record, messages } = example(kind, newId(), null);
  store.put(record);
  for (const entry of messages) store.put(entry);
  return record.id;
}

const userError = (code: string, reason: string | null, message: string) => ({ __typename: "UserError", code, reason, message, field: null, details: null });
const refused = (conversation: MockRecord | null, code: string, reason: string | null, message: string) => ({ conversation, errors: [userError(code, reason, message)] });
const refusedMessage = (code: string, reason: string | null, message: string) => ({ message: null, errors: [userError(code, reason, message)] });

/** Waiting first by how long they wait, then the newest message, as OLDEST_FIRST of the server. */
function ordered(records: MockRecord[], sort: unknown): MockRecord[] {
  const time = (record: MockRecord) => String(record.waitingSince ?? record.lastMessageAt);
  const sorted = [...records].sort((a, b) => time(a).localeCompare(time(b)));
  return sort === "OLDEST_FIRST" ? sorted : sorted.reverse();
}

export function conversationResolvers(deps: ConversationDeps) {
  const find = (store: Store, id: unknown) => (typeof id === "string" ? store.get("Conversation", id) : null);
  const messagesOf = (store: Store, conversationId: string) =>
    store
      .all("Message")
      .filter((record) => record.conversationId === conversationId)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));

  const changed = (tenantId: string, conversation: MockRecord) => {
    Object.assign(conversation, { version: Number(conversation.version) + 1, updatedAt: new Date().toISOString() });
    void deps.live().notify(tenantId, CONVERSATION_TOPIC, { type: "conversation", id: conversation.id });
  };
  const added = (tenantId: string, store: Store, conversation: MockRecord, record: MockRecord) => {
    store.put(record);
    conversation.lastMessageAt = record.createdAt;
    void deps.live().notify(tenantId, CONVERSATION_TOPIC, { type: "message", id: record.id });
  };
  const stale = (conversation: MockRecord, args: Args) => typeof args.version === "number" && args.version !== conversation.version;

  /** Runs a change of a conversation, with the checks that every change shares. */
  const change =
    (permission: string, run: (input: { store: Store; tenantId: string; conversation: MockRecord; me: MockActor; args: Args }) => unknown): Resolver =>
    (_parent, args, context) => {
      const session = allowed(context, permission);
      const store = deps.storeOf(session.tenantId);
      const conversation = find(store, args.id ?? args.conversationId);
      if (!conversation) return refused(null, "NOT_FOUND", null, "No conversation has this id.");
      if (stale(conversation, args)) return refused(conversation, "CONFLICT", "version_old", "The conversation was changed in the meantime.");
      return run({ store, tenantId: session.tenantId, conversation, me: deps.actorOf(context), args });
    };

  return {
    Query: {
      conversations: ((_parent, args, context) => {
        const session = allowed(context, "conversation.read");
        const filter = (args.filter ?? {}) as { status?: string[]; assigneeId?: string; customerId?: string; channel?: string; unassigned?: boolean };
        const store = deps.storeOf(session.tenantId);
        const records = store.all("Conversation").filter((record) => {
          const assignee = record.assignee as { id: string } | null;
          const customer = record.customer as { id: string } | null;
          if (filter.status && !filter.status.includes(String(record.status))) return false;
          if (filter.assigneeId && assignee?.id !== filter.assigneeId) return false;
          if (filter.customerId && customer?.id !== filter.customerId) return false;
          if (filter.unassigned && assignee) return false;
          return true;
        });
        return deps.connection("ConversationConnection", ordered(records, args.sort), args);
      }) as Resolver,
      conversation: ((_parent, args, context) => find(deps.storeOf(allowed(context, "conversation.read").tenantId), args.id)) as Resolver,
      messages: ((_parent, args, context) => {
        const store = deps.storeOf(allowed(context, "conversation.read").tenantId);
        // Newest first, and `after` pages to older ones, as readMessages of the server.
        return deps.connection("MessageConnection", messagesOf(store, String(args.conversationId)).reverse(), args);
      }) as Resolver,
      channels: ((_parent, _args, context) => deps.storeOf(allowed(context, "channel.read").tenantId).all("ChannelAccount")) as Resolver,
    },
    Mutation: {
      // PILOT-F3.3, as saveWidget of the server: one widget per company, websites as https origins, a color as #1a73e8.
      widgetSave: ((_parent, args, context) => {
        const session = allowed(context, "channel.manage");
        const store = deps.storeOf(session.tenantId);
        const input = args.input as { name: string; allowedOrigins: string[]; greeting?: string | null; color?: string | null };
        const fieldError = (field: string[], message: string, reason = "invalid") => ({ ...userError("VALIDATION", reason, message), field });
        const errors = [];
        const name = input.name.trim();
        if (!name) errors.push(fieldError(["input", "name"], "Enter the name.", "required"));
        const origins: string[] = [];
        input.allowedOrigins.forEach((value, index) => {
          const origin = value.trim().replace(/\/$/, "").toLowerCase();
          if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(origin)) errors.push(fieldError(["input", "allowedOrigins", String(index)], "Enter a website as https://www.example.com."));
          else if (!origins.includes(origin)) origins.push(origin);
        });
        const color = input.color?.trim() || null;
        if (color && !/^#[0-9a-f]{6}$/i.test(color)) errors.push(fieldError(["input", "color"], "Enter a color as #1a73e8."));
        const widget = store.all("ChannelAccount").find((record) => record.kind === "WEB") ?? null;
        if (errors.length > 0) return { channelAccount: widget, errors };
        const values = { name, allowedOrigins: origins, greeting: input.greeting?.trim() || null, color, updatedAt: new Date().toISOString() };
        if (args.id) {
          if (!widget || widget.id !== args.id) return { channelAccount: null, errors: [{ ...userError("NOT_FOUND", null, "No widget has this id."), field: ["id"] }] };
          if (typeof args.version === "number" && args.version !== widget.version) return { channelAccount: widget, errors: [userError("CONFLICT", "version_old", "The widget was changed in the meantime.")] };
          Object.assign(widget, values, { version: Number(widget.version) + 1 });
          return { channelAccount: widget, errors: [] };
        }
        if (widget) return { channelAccount: widget, errors: [{ ...userError("GUARD_FAILED", "too_many", "The company already has its widget."), details: { limit: 1 } }] };
        const created = { ...channel(newId(), "WEB", name), ...values, publicKey: `wk_${newId().replaceAll("-", "")}`, lastSeenAt: null };
        store.put(created);
        return { channelAccount: created, errors: [] };
      }) as Resolver,
      conversationAccept: change("conversation.reply", ({ store, tenantId, conversation, me }) => {
        if (!["AI_ACTIVE", "HUMAN_QUEUED", "WAITING_CUSTOMER", "HUMAN_ACTIVE"].includes(String(conversation.status))) {
          return refused(conversation, "INVALID_TRANSITION", null, "This conversation cannot be taken now.");
        }
        // Taking over stops the AI at once: an answer it was writing is dropped, also for the visitor.
        for (const record of messagesOf(store, conversation.id)) if (record.delivery === "WRITING") record.delivery = "DROPPED";
        Object.assign(conversation, { status: "HUMAN_ACTIVE", assignee: { __typename: "Membership", id: me.id, name: me.name }, waitingSince: null });
        changed(tenantId, conversation);
        return { conversation, errors: [] };
      }),
      messageSend: change("conversation.reply", ({ store, tenantId, conversation, me, args }) => {
        const body = String(args.body ?? "").trim();
        if (conversation.status !== "HUMAN_ACTIVE") return refusedMessage("INVALID_TRANSITION", null, "Take the conversation before you answer.");
        if ((conversation.assignee as { id: string } | null)?.id !== me.id) return refusedMessage("CONFLICT", "taken_by_other", "Another member answers this conversation.");
        if (!body) return refusedMessage("VALIDATION", "required", "Write a message.");
        const record = message(conversation.id, 0, { type: "MEMBER", id: me.id, name: me.name }, body, { delivery: "SENT", channel: (store.deref(conversation.channel) as MockRecord | null)?.kind ?? "WEB" });
        added(tenantId, store, conversation, record);
        changed(tenantId, conversation);
        return { message: record, errors: [] };
      }),
      messageAddInternal: change("conversation.reply", ({ store, tenantId, conversation, me, args }) => {
        const body = String(args.body ?? "").trim();
        if (!body) return refusedMessage("VALIDATION", "required", "Write a note.");
        const record = message(conversation.id, 0, { type: "MEMBER", id: me.id, name: me.name }, body, { isInternal: true, delivery: "SENT" });
        added(tenantId, store, conversation, record);
        return { message: record, errors: [] };
      }),
      // No AI answers before PILOT-B3, as aiOn of the server says.
      conversationReturnToAi: change("conversation.reply", ({ conversation }) => refused(conversation, "GUARD_FAILED", "ai_off", "AI does not answer for this company now.")),
      conversationResolve: change("conversation.reply", ({ tenantId, conversation }) => {
        if (!["HUMAN_QUEUED", "HUMAN_ACTIVE"].includes(String(conversation.status))) return refused(conversation, "INVALID_TRANSITION", null, "This conversation cannot be resolved now.");
        Object.assign(conversation, { status: "RESOLVED", waitingSince: null });
        changed(tenantId, conversation);
        return { conversation, errors: [] };
      }),
      conversationSpam: change("conversation.reply", ({ tenantId, conversation }) => {
        if (["RESOLVED", "CLOSED"].includes(String(conversation.status))) return refused(conversation, "INVALID_TRANSITION", null, "This conversation is already finished.");
        Object.assign(conversation, { status: "CLOSED", waitingSince: null });
        changed(tenantId, conversation);
        return { conversation, errors: [] };
      }),
      conversationLinkCustomer: change("conversation.reply", ({ store, tenantId, conversation, args }) => {
        if (typeof args.customerId !== "string" || !store.get("Customer", args.customerId)) return refused(conversation, "NOT_FOUND", null, "No customer has this id.");
        conversation.customer = ref("Customer", args.customerId);
        changed(tenantId, conversation);
        return { conversation, errors: [] };
      }),
    },
    Subscription: {
      conversationUpdated: {
        subscribe: ((_parent, _args, context) => {
          const session = allowed(context, "conversation.read");
          const store = deps.storeOf(session.tenantId);
          return new Repeater<MockRecord>(async (push, stop) => {
            const stopListening = await deps.live().listen(session.tenantId, CONVERSATION_TOPIC, (update) => {
              const record = update.type === "conversation" ? store.get("Conversation", update.id) : null;
              if (record) void push(record);
            });
            await stop;
            await stopListening();
          });
        }) as GraphQLFieldResolver<unknown, GraphQLContext, never>,
        resolve: (record: MockRecord) => record,
      },
      messageAdded: {
        subscribe: ((_parent, args: { conversationId: string }, context) => {
          const session = allowed(context, "conversation.read");
          const store = deps.storeOf(session.tenantId);
          return new Repeater<MockRecord>(async (push, stop) => {
            const stopListening = await deps.live().listen(session.tenantId, CONVERSATION_TOPIC, (update) => {
              const record = update.type === "message" ? store.get("Message", update.id) : null;
              if (record && record.conversationId === args.conversationId) void push(record);
            });
            await stop;
            await stopListening();
          });
        }) as GraphQLFieldResolver<unknown, GraphQLContext, never>,
        resolve: (record: MockRecord) => record,
      },
    },
  };
}
