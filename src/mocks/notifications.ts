import type { GraphQLFieldResolver } from "graphql";
import { Repeater } from "graphql-yoga";
import { TOPIC_NAMES, TOPICS, type Topic, type TopicName } from "@/modules/notifications/topics";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import { t, type MessageKey } from "@/ui/messages";
import type { MockRecord, Store } from "./store";
import { MINUTE_MS } from "@/platform/time/units";

// The mock of the notices of PILOT-B10, for the bell and the page of notifications of PILOT-F9. It keeps what the pages
// show: a member sees the topics their role may be told of; a notice of a record that is gone is not shown; reading
// again changes nothing; staff choose the page and email only. Each conversation that waits for a person gets a notice
// of conversation_waiting when the bell asks, as the server makes one when it starts to wait.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

export interface NotificationDeps {
  storeOf: (tenantId: string) => Store;
  connection: (typename: string, records: MockRecord[], args: Args) => unknown;
  /** True if the person is an owner of the company, for the topics told to owners. */
  isOwner: (context: GraphQLContext) => boolean;
}

const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE_MS).toISOString();
const STAFF_CHANNELS = ["IN_APP", "EMAIL"];

/** The subject types of the schema and the type of the record of the mock. */
const RECORD_TYPES: Record<string, string> = {
  CUSTOMER: "Customer",
  LEAD: "Lead",
  SALES_ORDER: "SalesOrder",
  APPOINTMENT: "Appointment",
  INVOICE: "Invoice",
  CONVERSATION: "Conversation",
};

/** A notice of a topic about a record, made this many minutes ago. */
export function notice(topic: TopicName, subject: { type: string; id: string; label: string } | null, values: Record<string, string>, minutesAgo: number, read = false): MockRecord {
  const at = ago(minutesAgo);
  return {
    __typename: "Notification",
    id: newId(),
    createdAt: at,
    updatedAt: at,
    version: 1,
    topic,
    title: t(`notifications.titles.${topic}` as MessageKey, values),
    body: null,
    subject: subject && { __typename: "Subject", ...subject },
    readAt: read ? at : null,
  };
}

/** The example notices of alpha: a new lead and a changed booking, unread, and a message that failed, read. */
export function notificationRecords(records: { Lead?: MockRecord[]; Customer?: MockRecord[]; SalesOrder?: MockRecord[] }): Record<string, MockRecord[]> {
  const lead = records.Lead?.find((entry) => entry.contactName === "J. Stone") ?? records.Lead?.[0];
  const customer = records.Customer?.[1];
  const order = records.SalesOrder?.[0];
  const customerOf = (record: MockRecord | undefined) => records.Customer?.find((customer) => customer.id === (record?.customer as { id?: string } | null)?.id);
  const name = String(customerOf(order)?.displayName ?? "A customer");
  return {
    Notification: [
      ...(lead ? [notice("lead_new", { type: "LEAD", id: lead.id, label: String(lead.contactName) }, { name: String(lead.contactName) }, 20)] : []),
      ...(order ? [notice("online_booking", { type: "SALES_ORDER", id: order.id, label: String(order.number) }, { name }, 120)] : []),
      ...(customer ? [notice("message_failed", { type: "CUSTOMER", id: customer.id, label: String(customer.displayName) }, { name: String(customer.displayName) }, 60 * 26, true)] : []),
    ],
  };
}

export function notificationResolvers(deps: NotificationDeps) {
  /** True if the person may be told of the topic, by the permission of the topic or as an owner. */
  function mayBeTold(context: GraphQLContext, topic: TopicName, subjectType: string | null): boolean {
    const entry: Topic = TOPICS[topic];
    if (entry.audience === "owner") return deps.isOwner(context);
    const permission = (subjectType && entry.permissionOf?.[subjectType.toLowerCase()]) || entry.permission;
    return permission !== null && Boolean(context.session?.can(permission));
  }

  /** Adds a notice for each conversation that waits for a person and has none yet. */
  function noticeWaiting(store: Store) {
    const told = new Set(store.all("Notification").map((record) => (record.subject as { id?: string } | null)?.id));
    for (const conversation of store.all("Conversation")) {
      if (conversation.status !== "HUMAN_QUEUED" || told.has(conversation.id)) continue;
      const name = String(conversation.visitorName ?? conversation.visitorPhone ?? conversation.visitorEmail ?? "A visitor");
      const record = notice("conversation_waiting", { type: "CONVERSATION", id: conversation.id, label: name }, { name }, 0);
      store.put({ ...record, createdAt: String(conversation.waitingSince ?? record.createdAt), updatedAt: String(conversation.waitingSince ?? record.updatedAt) });
    }
  }

  /** The notices the person sees: of their topics, and of records that are still there. */
  function shown(context: GraphQLContext, store: Store): MockRecord[] {
    return store.all("Notification").filter((record) => {
      const subject = record.subject as { type: string; id: string } | null;
      if (!mayBeTold(context, record.topic as TopicName, subject?.type ?? null)) return false;
      return !subject || !RECORD_TYPES[subject.type] || store.get(RECORD_TYPES[subject.type], subject.id) !== null;
    });
  }

  /** The topics the person may be told of, in the order of the table. */
  const listed = (context: GraphQLContext) =>
    TOPIC_NAMES.filter((topic) => [null, ...Object.keys((TOPICS[topic] as Topic).permissionOf ?? {})].some((table) => mayBeTold(context, topic, table)));

  function preferences(context: GraphQLContext, store: Store) {
    const chosen = store.singleton(`notificationPreferences:${context.session?.actor.id}`, () => new Map<string, string[]>()) as Map<string, string[]>;
    return {
      chosen,
      list: () =>
        listed(context).map((topic) => ({
          __typename: "NotificationPreference",
          topic,
          channels: chosen.get(topic) ?? ["IN_APP", ...(TOPICS[topic].email ? ["EMAIL"] : [])],
        })),
    };
  }

  const error = (code: string, reason: string | null, message: string, field: string[] | null) => ({ __typename: "UserError", code, reason, message, field, details: null });

  const Query: Record<string, Resolver> = {
    notifications: (_parent, args, context) => {
      const session = allowed(context, "self.read");
      const store = deps.storeOf(session.tenantId);
      noticeWaiting(store);
      const rows = shown(context, store)
        .filter((record) => !args.unreadOnly || !record.readAt)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.id.localeCompare(a.id));
      return { ...(deps.connection("NotificationConnection", rows, args) as object), totalCount: null };
    },
    notificationPreferences: (_parent, _args, context) => {
      const session = allowed(context, "self.read");
      return preferences(context, deps.storeOf(session.tenantId)).list();
    },
  };

  const Mutation: Record<string, Resolver> = {
    notificationRead: (_parent, args, context) => {
      const session = allowed(context, "self.manage");
      const store = deps.storeOf(session.tenantId);
      const record = shown(context, store).find((entry) => entry.id === args.id) ?? null;
      if (!record) return { notification: null, errors: [error("NOT_FOUND", null, "No notification has this id.", ["id"])] };
      if (typeof args.version === "number" && args.version !== record.version) {
        return { notification: record, errors: [error("CONFLICT", "version_old", "The notification was changed in the meantime.", null)] };
      }
      if (!record.readAt) Object.assign(record, { readAt: new Date().toISOString(), updatedAt: new Date().toISOString(), version: Number(record.version) + 1 });
      return { notification: record, errors: [] };
    },
    notificationPreferenceSet: (_parent, args, context) => {
      const session = allowed(context, "self.manage");
      const { chosen, list } = preferences(context, deps.storeOf(session.tenantId));
      const topic = String(args.topic);
      if (!listed(context).includes(topic as TopicName)) {
        return { notificationPreference: null, errors: [error("VALIDATION", "topic_unknown", "There is no such topic for this member.", ["topic"])] };
      }
      const channels = (args.channels as string[]) ?? [];
      if (channels.some((channel) => !STAFF_CHANNELS.includes(channel))) {
        return { notificationPreference: null, errors: [error("VALIDATION", "channel_not_offered", "Staff get notices on the page and by email only.", ["channels"])] };
      }
      chosen.set(topic, STAFF_CHANNELS.filter((channel) => channels.includes(channel)));
      return { notificationPreference: list().find((entry) => entry.topic === topic) ?? null, errors: [] };
    },
  };

  return { Query, Mutation };
}

/**
 * `notificationReceived` of the mock: the subscription is open, so a page that listens stays live (PILOT-F7.D26), but
 * it pushes nothing. The bell of the mock reads the notices by asking, as the bell does.
 */
export const notificationSubscription = {
  notificationReceived: {
    subscribe: ((_parent, _args, context) => {
      allowed(context, "self.read");
      return new Repeater<never>(async (_push, stop) => {
        await stop;
      });
    }) as GraphQLFieldResolver<unknown, GraphQLContext, never>,
    resolve: (record: unknown) => record,
  },
};
