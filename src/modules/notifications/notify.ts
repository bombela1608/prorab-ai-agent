import type { Prisma } from "@/generated/prisma/client";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { eventBus } from "@/platform/events";
import { newId } from "@/platform/ids";
import type { ScopeFilter, StaffAccess } from "@/platform/permissions";
import { accessOf, MEMBER_ACCESS } from "@/modules/team/access";
import { visibleIds } from "./subjects";
import { permissionOf, TOPICS, type Topic, type TopicName } from "./topics";
import { MINUTE_MS } from "@/platform/time/units";

// Making notices for members (PILOT-B10). Who is told comes from the topic, the permissions and the range of the record;
// how, from the choices of each member.

/** Several events of one record and topic within this time give one email. */
export const EMAIL_BATCH_MINUTES = 5;

/** The channels of the page and of email, as stored. SMS and push for staff are not offered. */
export const IN_APP = "in_app";
export const EMAIL = "email";
export const STAFF_CHANNELS = [IN_APP, EMAIL] as const;

/** The event of new notices on the page; its handler tells the open pages of their members. */
export const NOTIFICATION_CREATED = "notification.created";

/** The key of the payload that holds the name of the record, as the page shows it in the notice. */
export const SUBJECT_LABEL = "subjectLabel";

export interface Notice {
  topic: TopicName;
  /** The record the notice is about, or null for one about the company, such as chat_spike. */
  subject: { type: string; id: string; label: string } | null;
  /** What caused the notice, such as the id of an event. The same cause gives one notice to each member. */
  cause: string;
  /** Values of the title, such as the name of a customer. */
  values?: Record<string, string | number>;
  /** The memberships of a topic for named people, such as the author of a quote. */
  to?: readonly string[];
}

/** A member who may be told: their access, with what the email needs. */
export interface Candidate {
  access: StaffAccess;
  email: string;
  name: string;
}

/**
 * May this member get a notice of the topic about the record? It does not look at the record; see toldOf. The owner
 * topics go to owners, the others need the permission, and some its range over the whole company.
 */
export function mayBeTold(topic: TopicName, subjectType: string | null, access: StaffAccess): boolean {
  const entry: Topic = TOPICS[topic];
  const permission = permissionOf(topic, subjectType);
  if (permission === null) return access.isOwner;
  const scope = access.scopes.get(permission);
  if (!scope) return false;
  return !entry.wholeRange || (scope === "ALL" && access.locationIds === null);
}

/** The range filter of a member for one permission, as the lists of its module use it. */
export function filterOf(access: StaffAccess, permission: string): ScopeFilter {
  return { scope: access.scopes.get(permission)!, membershipId: access.membershipId, employeeId: access.employeeId, locationIds: access.locationIds };
}

/** The members who are told: allowed by the topic, with the record in their range. Cost: one query per member with a record. */
export async function toldOf(tx: Transaction, notice: Pick<Notice, "topic" | "subject">, candidates: Candidate[]): Promise<Candidate[]> {
  const told: Candidate[] = [];
  for (const candidate of candidates) {
    if (!mayBeTold(notice.topic, notice.subject?.type ?? null, candidate.access)) continue;
    const permission = permissionOf(notice.topic, notice.subject?.type ?? null);
    if (notice.subject && permission) {
      if (!(await visibleIds(tx, filterOf(candidate.access, permission), notice.subject.type, [notice.subject.id])).has(notice.subject.id)) continue;
    }
    told.push(candidate);
  }
  return told;
}

/** The active members with a login, as candidates. */
export async function candidates(tx: Transaction, where: Prisma.MembershipWhereInput = {}): Promise<Candidate[]> {
  const rows = await tx.membership.findMany({
    where: { AND: [where, { status: "active", userId: { not: null } }] },
    select: { ...MEMBER_ACCESS, user: { select: { email: true, fullName: true } } },
  });
  return rows.map((row) => ({ access: accessOf(row, row.userId!), email: row.user!.email, name: row.user!.fullName }));
}

/** The channels a member chose for a topic, or those of the topic until they choose. */
export function channelsOf(topic: TopicName, chosen: readonly string[] | undefined): string[] {
  return chosen ? [...chosen] : [IN_APP, ...(TOPICS[topic].email ? [EMAIL] : [])];
}

/**
 * Tells the members of a topic about a record, on the page and by email as each chose. The person who caused it is not
 * told. Returns the number of members told. The same cause again adds nothing.
 * Cost: the members, one range query per member, their choices, one insert per channel, one read of the new notices,
 * one event when there are some, one query for recent emails.
 */
export async function notify(tx: Transaction, context: RequestContext, notice: Notice): Promise<number> {
  const entry: Topic = TOPICS[notice.topic];
  const where: Prisma.MembershipWhereInput =
    entry.audience === "owner" ? { isOwner: true } : entry.audience === "named" ? { id: { in: [...(notice.to ?? [])] } } : {};
  const self = context.actor.type === "member" ? context.actor.id : null;
  const told = (await toldOf(tx, notice, await candidates(tx, where))).filter((candidate) => candidate.access.membershipId !== self);
  if (told.length === 0) return 0;
  const ids = told.map((candidate) => candidate.access.membershipId);
  const chosen = new Map(
    (await tx.notificationPreference.findMany({ where: { membershipId: { in: ids }, topic: notice.topic }, select: { membershipId: true, channels: true } })).map(
      (row) => [row.membershipId!, row.channels],
    ),
  );
  const now = context.now;
  const base = {
    tenantId: context.tenantId,
    recipientType: "membership",
    topic: notice.topic,
    template: notice.topic,
    payload: { ...notice.values, ...(notice.subject ? { [SUBJECT_LABEL]: notice.subject.label } : {}) } as Prisma.InputJsonObject,
    subjectType: notice.subject?.type ?? null,
    subjectId: notice.subject?.id ?? null,
    dedupKey: `${notice.topic}:${notice.cause}`,
  };
  const wants = (channel: string) => ids.filter((id) => channelsOf(notice.topic, chosen.get(id)).includes(channel));
  const onPage = wants(IN_APP).map((recipientId) => ({ ...base, id: newId(), recipientId, channel: IN_APP, sentAt: now, createdAt: now, updatedAt: now }));
  await tx.notification.createMany({ data: onPage, skipDuplicates: true });
  // Only the notices made now go to the open pages: a cause handled again finds its rows and announces nothing.
  const made = await tx.notification.findMany({ where: { id: { in: onPage.map((row) => row.id) } }, select: { id: true, recipientId: true } });
  if (made.length > 0) {
    await eventBus().publish(tx, {
      id: newId(),
      type: NOTIFICATION_CREATED,
      tenantId: context.tenantId,
      occurredAt: now,
      entity: { type: "notification", id: made[0].id },
      data: { notices: made.map((row) => ({ id: row.id, membershipId: row.recipientId })) },
    });
  }
  // One email per record and topic in EMAIL_BATCH_MINUTES: a member who got one lately is not mailed again.
  const mailed = new Set(
    (
      await tx.notification.findMany({
        where: { channel: EMAIL, topic: notice.topic, subjectId: base.subjectId, recipientId: { in: ids }, createdAt: { gt: new Date(now.getTime() - EMAIL_BATCH_MINUTES * MINUTE_MS) } },
        select: { recipientId: true },
      })
    ).map((row) => row.recipientId),
  );
  const sendAfter = new Date(now.getTime() + (entry.emailDelayMinutes ?? 0) * MINUTE_MS);
  await tx.notification.createMany({
    data: wants(EMAIL)
      .filter((id) => !mailed.has(id))
      .map((recipientId) => ({ ...base, id: newId(), recipientId, channel: EMAIL, sendAfter, createdAt: now, updatedAt: now })),
    skipDuplicates: true,
  });
  return told.length;
}

/** The error of an email that its story withdrew before it was due. */
export const WITHDRAWN = "Withdrawn: the cause ended before the email was due.";

/**
 * Stops the emails of a topic about a record that are not sent yet, such as conversation_waiting once a person took the
 * conversation. The notices on the page stay. Returns the number of emails stopped.
 */
export async function withdrawEmails(tx: Transaction, now: Date, topic: TopicName, subjectId: string): Promise<number> {
  const { count } = await tx.notification.updateMany({
    where: { channel: EMAIL, topic, subjectId, sentAt: null, failedAt: null },
    data: { failedAt: now, error: WITHDRAWN, updatedAt: now, version: { increment: 1 } },
  });
  return count;
}
