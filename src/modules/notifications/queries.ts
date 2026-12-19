import type { Prisma } from "@/generated/prisma/client";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { AppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import type { StaffAccess } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { t, type MessageKey } from "@/ui/messages";
import { channelsOf, filterOf, IN_APP, mayBeTold, SUBJECT_LABEL } from "./notify";
import { visibleIds } from "./subjects";
import { permissionOf, TOPIC_NAMES, TOPICS, type Topic, type TopicName } from "./topics";

// Reading the notices and choices of the member (PILOT-B10). A notice is shown only while the member may still be told
// of it: it is checked again on reading, so a notice of a record that left their range disappears.

/** Largest page of a list. See docs/api/README.md#graphql-conventions. */
const MAX_PAGE = 100;
const DEFAULT_PAGE = 50;

type Row = Prisma.NotificationGetPayload<object>;

function pageSize(first: unknown): number {
  return Math.min(Math.max(Number(first ?? DEFAULT_PAGE), 0), MAX_PAGE);
}

function cursor(after: unknown): string | null {
  if (after == null) return null;
  if (typeof after !== "string" || !isUuid(after)) throw new AppError("VALIDATION", "The cursor is not valid.");
  return after;
}

/** The subject types of the GraphQL schema are the table names in capitals. */
const subjectTypeOf = (table: string) => table.toUpperCase();

/** Tables that a notice can name but Subject of the schema cannot: the page opens tasks from their own list. */
const UNSHOWN_SUBJECTS: ReadonlySet<string> = new Set(["task"]);

/** The title of a notice, from the message files, with the values it was made with. */
export function titleOf(topic: string, payload: unknown): string {
  return t(`notifications.titles.${topic}` as MessageKey, (payload ?? {}) as Record<string, string | number>);
}

function shape(row: Row) {
  const payload = (row.payload ?? {}) as Record<string, string | number>;
  return {
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
    title: titleOf(row.topic, payload),
    body: null,
    subject: row.subjectType && row.subjectId && !UNSHOWN_SUBJECTS.has(row.subjectType) ? { type: subjectTypeOf(row.subjectType), id: row.subjectId, label: String(payload[SUBJECT_LABEL] ?? "") } : null,
    readAt: row.readAt,
  };
}

/** The rows the member may still see. Cost: one range query per table of the rows. */
async function stillTold(tx: Transaction, access: StaffAccess, rows: Row[]): Promise<Row[]> {
  const allowed = rows.filter((row) => (TOPIC_NAMES as string[]).includes(row.topic) && mayBeTold(row.topic as TopicName, row.subjectType, access));
  const visible = new Map<string, Set<string>>();
  for (const row of allowed) {
    if (!row.subjectType || !row.subjectId) continue;
    const key = `${row.topic}:${row.subjectType}`;
    if (visible.has(key)) continue;
    const filter = filterOf(access, permissionOf(row.topic as TopicName, row.subjectType)!);
    const ids = allowed.filter((other) => other.topic === row.topic && other.subjectType === row.subjectType).map((other) => other.subjectId!);
    visible.set(key, await visibleIds(tx, filter, row.subjectType, ids));
  }
  return allowed.filter((row) => !row.subjectType || !row.subjectId || visible.get(`${row.topic}:${row.subjectType}`)!.has(row.subjectId));
}

/** A notice on the page of the member, if they may still see it. */
export async function ownNotification(tx: Transaction, context: RequestContext, id: string): Promise<Row | null> {
  const access = context.access;
  if (!access) return null;
  const row = await tx.notification.findFirst({ where: { id, recipientId: access.membershipId, channel: IN_APP } });
  return row ? ((await stillTold(tx, access, [row]))[0] ?? null) : null;
}

/** `notification` payload: the notice as it is now. */
export async function readNotification(context: RequestContext, id: string) {
  return withTenant(context.tenantId, async (tx) => {
    const row = await ownNotification(tx, context, id);
    return row ? shape(row) : null;
  });
}

/**
 * `notifications`: the notices on the page of the member, newest first. A page can be shorter than asked when notices
 * on it are no longer shown; hasNextPage still tells whether more follow.
 */
export async function readNotifications(context: RequestContext, args: Record<string, unknown>) {
  const access = context.access;
  const first = pageSize(args.first);
  const after = cursor(args.after);
  if (!access) return { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: null };
  const where: Prisma.NotificationWhereInput = { recipientId: access.membershipId, channel: IN_APP, ...(args.unreadOnly ? { readAt: null } : {}) };
  return withTenant(context.tenantId, async (tx) => {
    const rows = await tx.notification.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: first + 1, ...(after ? { cursor: { id: after }, skip: 1 } : {}) });
    const page = rows.slice(0, first);
    const nodes = (await stillTold(tx, access, page)).map(shape);
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: page.at(-1)?.id ?? null }, totalCount: null };
  });
}

/** The topics the member can be told of, in the order of the table. */
export function listedTopics(access: StaffAccess): TopicName[] {
  return TOPIC_NAMES.filter((topic) => {
    const entry: Topic = TOPICS[topic];
    return [null, ...Object.keys(entry.permissionOf ?? {})].some((table) => mayBeTold(topic, table, access));
  });
}

/** `notificationPreferences`: each listed topic with the channels the member chose, or those of the topic. */
export async function readPreferences(context: RequestContext) {
  const access = context.access;
  if (!access) return [];
  const chosen = await withTenant(context.tenantId, (tx) => tx.notificationPreference.findMany({ where: { membershipId: access.membershipId }, select: { topic: true, channels: true } }));
  const byTopic = new Map(chosen.map((row) => [row.topic, row.channels]));
  return listedTopics(access).map((topic) => ({ topic, channels: channelsOf(topic, byTopic.get(topic)).map((channel) => channel.toUpperCase()) }));
}
