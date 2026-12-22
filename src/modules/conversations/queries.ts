import type { Prisma } from "@/generated/prisma/client";
import { customersByIds, customersInRange, LEAD_INCLUDE, leadsInRange, leadsOf } from "@/modules/crm";
import { memberNames, membershipsByIds } from "@/modules/team/queries";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { AppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { actorName } from "@/platform/transitions/history";
import { CONVERSATION } from "@/platform/transitions";
import { STAFF_EVENTS } from "./rules";
import { pageCursor, pageSize } from "@/platform/paging";

// Reads of channels, conversations and messages for docs/api/graphql/staff/02-pilot.graphql (PILOT-B1), in the shape of
// the schema. Internal notes are read only here, in the staff schema.

/** The most a page of conversations or messages holds. See "Page of a list" in the milestones. */
const CONVERSATION_MAX_PAGE = 50;

/** An id of a filter, checked: the column is a UUID, and the database refuses anything else as an internal error. */
function filterId(value: string | null | undefined, what: string): string | null {
  if (!value) return null;
  if (!isUuid(value)) throw new AppError("VALIDATION", `The id of the ${what} is not valid.`);
  return value;
}

type ChannelRow = Prisma.ChannelAccountGetPayload<object>;
type ConversationRow = Prisma.ConversationGetPayload<{ include: { channel: true; handoffs: true } }>;
type MessageRow = Prisma.MessageGetPayload<object>;

/** A channel as the schema has it. The greeting and color of a widget are in its settings. */
export function channelShape(row: ChannelRow) {
  const settings = (row.settings ?? {}) as { greeting?: string | null; color?: string | null; missing?: string[] };
  return {
    ...row,
    kind: row.kind.toUpperCase(),
    registration: row.registration.toUpperCase(),
    greeting: settings.greeting ?? null,
    color: settings.color ?? null,
    missing: settings.missing ?? [],
  };
}

/** The channels of the company: in the pilot, its widget. */
export async function readChannels(context: RequestContext) {
  return withTenant(context.tenantId, async (tx) => (await tx.channelAccount.findMany({ orderBy: { createdAt: "asc" } })).map(channelShape));
}

const CONVERSATION_INCLUDE = { channel: true, handoffs: { orderBy: { requestedAt: "desc" }, take: 1 } } satisfies Prisma.ConversationInclude;

/** The events this person can send now, by status and permission. */
function allowedEvents(status: string, context: RequestContext): string[] {
  if (!context.can("conversation.reply")) return [];
  return [...new Set(CONVERSATION.rows.filter((row) => row.from === status && STAFF_EVENTS.has(row.event)).map((row) => row.event))];
}

/** Conversations in the shape of the schema, with their customer, assignee, handoff and lead where the person may see them. */
async function conversationsOf(tx: Transaction, context: RequestContext, current: ConversationRow[]) {
  if (current.length === 0) return [];
  // The previous conversations are shaped with the same lookups, so their assignee, customer and lead show where the
  // person may see them (#105).
  const previous = await tx.conversation.findMany({ where: { id: { in: current.flatMap((row) => (row.previousId ? [row.previousId] : [])) } }, include: CONVERSATION_INCLUDE });
  const rows = [...current, ...previous];
  const members = await membershipsByIds(tx, context, [...rows.map((row) => row.assigneeMembershipId), ...rows.flatMap((row) => row.handoffs.map((handoff) => handoff.acceptedBy))]);
  const customerIds = rows.flatMap((row) => (row.customerId ? [row.customerId] : []));
  const visibleCustomers = context.can("customer.read") && customerIds.length > 0
    ? await tx.customer.findMany({ where: { AND: [{ id: { in: customerIds } }, customersInRange(scopeFilter(context, "customer.read"))] }, select: { id: true } })
    : [];
  const customers = visibleCustomers.length > 0 ? await customersByIds(tx, context, visibleCustomers.map((row) => row.id)) : new Map();
  const leadRows = context.can("lead.read")
    ? await tx.lead.findMany({ where: { AND: [{ conversationId: { in: rows.map((row) => row.id) } }, leadsInRange(scopeFilter(context, "lead.read"))] }, include: LEAD_INCLUDE })
    : [];
  const leads = new Map((await leadsOf(tx, context, leadRows)).map((lead) => [lead.conversationId as string, lead]));
  const previousShapes = new Map(previous.map((row) => [row.id, shape(row, null)]));

  function shape(row: ConversationRow, previousShape: unknown) {
    const handoff = row.handoffs[0] ?? null;
    return {
      ...row,
      status: row.status.toUpperCase(),
      allowedEvents: allowedEvents(row.status, context),
      channel: row.channel ? channelShape(row.channel) : null,
      customer: row.customerId ? (customers.get(row.customerId) ?? null) : null,
      assignee: row.assigneeMembershipId ? (members.get(row.assigneeMembershipId) ?? null) : null,
      senderUnverified: false,
      handoff: handoff ? { ...handoff, acceptedBy: handoff.acceptedBy ? (members.get(handoff.acceptedBy) ?? null) : null } : null,
      previous: previousShape,
      lead: leads.get(row.id) ?? null,
      orders: [],
    };
  }

  return current.map((row) => shape(row, row.previousId ? (previousShapes.get(row.previousId) ?? null) : null));
}

type ConversationFilter = { status?: string[] | null; assigneeId?: string | null; channel?: string | null; customerId?: string | null; unassigned?: boolean | null };

/** Customer conversations of the company, newest message first; OLDEST_FIRST puts the longest waiting first. */
export async function readConversations(context: RequestContext, args: Record<string, unknown>, options: { countOnly?: boolean } = {}) {
  const first = pageSize(args.first, CONVERSATION_MAX_PAGE);
  const after = pageCursor(args.after);
  const input = (args.filter ?? {}) as ConversationFilter;
  const assigneeId = filterId(input.assigneeId, "member");
  const customerId = filterId(input.customerId, "customer");
  const where: Prisma.ConversationWhereInput = {
    AND: [
      { audience: "customer" },
      input.status?.length ? { status: { in: input.status.map((status) => status.toLowerCase()) } } : {},
      assigneeId ? { assigneeMembershipId: assigneeId } : {},
      input.unassigned ? { assigneeMembershipId: null } : {},
      input.channel ? { channel: { kind: input.channel.toLowerCase() } } : {},
      customerId ? { customerId } : {},
    ],
  };
  const orderBy: Prisma.ConversationOrderByWithRelationInput[] =
    args.sort === "OLDEST_FIRST"
      ? [{ waitingSince: { sort: "asc", nulls: "last" } }, { lastMessageAt: "asc" }, { id: "asc" }]
      : [{ lastMessageAt: "desc" }, { id: "desc" }];
  return withTenant(context.tenantId, async (tx) => {
    // The badge of the inbox in the menu of every page asks for the count alone (#359).
    if (options.countOnly) return { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: await tx.conversation.count({ where }) };
    const rows = await tx.conversation.findMany({ where, include: CONVERSATION_INCLUDE, orderBy, take: first + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });
    const nodes = await conversationsOf(tx, context, rows.slice(0, first));
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null }, totalCount: await tx.conversation.count({ where }) };
  });
}

/** Customer conversations by id in the shape of the schema, for the runs of AI (PILOT-B3); ids of other audiences give nothing. */
export async function conversationsByIds(tx: Transaction, context: RequestContext, ids: string[]) {
  if (ids.length === 0) return new Map<string, Awaited<ReturnType<typeof conversationsOf>>[number]>();
  const rows = await tx.conversation.findMany({ where: { id: { in: [...new Set(ids)] }, audience: "customer" }, include: CONVERSATION_INCLUDE });
  return new Map((await conversationsOf(tx, context, rows)).map((shape) => [shape.id, shape]));
}

/** One customer conversation, or null. */
export async function readConversation(context: RequestContext, id: string) {
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.conversation.findFirst({ where: { id, audience: "customer" }, include: CONVERSATION_INCLUDE });
    return row ? (await conversationsOf(tx, context, [row]))[0] : null;
  });
}

/** Messages in the shape of the schema: the author by name, the channel and delivery in capitals. */
async function messagesOf(tx: Transaction, rows: MessageRow[], visitorName: string | null) {
  const names = await memberNames(tx, rows.flatMap((row) => (row.authorType === "staff" ? [row.authorId] : [])));
  return rows.map((row) => {
    const type = row.authorType === "staff" ? "member" : row.authorType === "customer" ? (row.authorId ? "customer" : "visitor") : row.authorType;
    const name = (row.authorId && names.get(row.authorId)) || (type === "visitor" && visitorName) || actorName(type);
    return {
      ...row,
      author: { type: type.toUpperCase(), id: row.authorId, name },
      kind: row.kind.toUpperCase(),
      channel: row.channel.toUpperCase(),
      delivery: row.deliveryState.toUpperCase(),
      run: null,
    };
  });
}

/** The messages of a conversation, newest first, with internal notes. */
export async function readMessages(context: RequestContext, args: { conversationId: string; first?: number | null; after?: string | null }) {
  const first = pageSize(args.first, CONVERSATION_MAX_PAGE);
  const after = pageCursor(args.after);
  if (!isUuid(args.conversationId)) return { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: 0 };
  return withTenant(context.tenantId, async (tx) => {
    const conversation = await tx.conversation.findFirst({ where: { id: args.conversationId, audience: "customer" }, select: { id: true, visitorName: true } });
    if (!conversation) return { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: 0 };
    const where = { conversationId: conversation.id };
    const rows = await tx.message.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: first + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });
    const nodes = await messagesOf(tx, rows.slice(0, first), conversation.visitorName);
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: nodes.at(-1)?.id ?? null }, totalCount: await tx.message.count({ where }) };
  });
}

/** One message with its author, or null. */
export async function readMessage(context: RequestContext, id: string) {
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.message.findFirst({ where: { id, conversation: { audience: "customer" } }, include: { conversation: { select: { visitorName: true } } } });
    if (!row) return null;
    const { conversation, ...message } = row;
    return (await messagesOf(tx, [message], conversation.visitorName))[0];
  });
}
