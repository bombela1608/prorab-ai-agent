import type { CommandScope } from "@/platform/commands";
import type { DomainEvent, EventBus } from "@/platform/events";
import type { UserError } from "@/platform/errors";
import { audit } from "@/platform/audit";
import { newId } from "@/platform/ids";
import { MEMBERSHIP, transition } from "@/platform/transitions";
import { asSystem, SERVING_STATUS, withTenant } from "@/platform/tenancy";
import { hashToken } from "@/modules/identity/secrets";

// Invitations of MVP-B4. The link belongs to one membership and one email. The email waits in outbox_event as the
// event of the membership; its handler queues the email, and the token is made when the email is sent (send-messages.ts).

/** The events after which an invitation email is due: a new invitation, and one sent again. */
export const INVITATION_EVENTS = ["membership.created", "membership.reinvited"] as const;

/** The language of the emails in the MVP. */
const LOCALE = "en-US";

interface OpenInvitation {
  tokenId: string;
  tenantId: string;
  membershipId: string;
  email: string;
  roleName: string;
  tenantName: string;
  tenantSlug: string;
  expiresAt: Date;
}

/**
 * The invitation of a link, or null for a link that is unknown, used, withdrawn or expired. A link made before the
 * invitation was withdrawn and sent again is old too: its token is older than the newest change to `invited`.
 * Cost: one system query for the token, and one company transaction.
 */
export async function openInvitation(token: string, now: Date = new Date()): Promise<OpenInvitation | null> {
  if (!token) return null;
  const row = await asSystem((tx) => tx.authToken.findUnique({ where: { tokenHash: hashToken(token) } }));
  if (!row || row.purpose !== "invitation" || row.subjectType !== "membership" || !row.tenantId || row.usedAt || row.expiresAt <= now) return null;
  const tenantId = row.tenantId;
  return withTenant(tenantId, async (tx) => {
    const membership = await tx.membership.findUnique({ where: { id: row.subjectId }, include: { role: { select: { name: true } }, tenant: { select: { legalName: true, slug: true, status: true } } } });
    // An invitation into a company that is closing or deleted no longer works (#325).
    if (!membership || membership.status !== "invited" || membership.tenant.status !== SERVING_STATUS) return null;
    const invited = await tx.stateTransition.findFirst({
      where: { entityType: MEMBERSHIP.machine, entityId: membership.id, toState: "invited" },
      orderBy: { occurredAt: "desc" },
      select: { occurredAt: true },
    });
    if (invited && invited.occurredAt > row.createdAt) return null;
    return {
      tokenId: row.id,
      tenantId,
      membershipId: membership.id,
      email: membership.email,
      roleName: membership.role.name,
      tenantName: membership.tenant.legalName,
      tenantSlug: membership.tenant.slug,
      expiresAt: row.expiresAt,
    };
  });
}

/** `invitation`: what the page of the link shows. */
export async function readInvitation(token: string, now: Date = new Date()) {
  const invitation = await openInvitation(token, now);
  return invitation && { tenantName: invitation.tenantName, roleName: invitation.roleName, email: invitation.email, expiresAt: invitation.expiresAt };
}

/** The email of an open invitation, or null. Sign-up from the link uses it: the same email counts as verified. */
export async function invitedEmail(token: unknown, now: Date = new Date()): Promise<string | null> {
  return typeof token === "string" ? ((await openInvitation(token, now))?.email ?? null) : null;
}

const refusal = (code: UserError["code"], reason: string, message: string): { accountMembership: null; errors: UserError[] } => ({
  accountMembership: null,
  errors: [{ code, reason, message, field: ["token"] }],
});

/**
 * `invitationAccept`: joins the company of the link. Needs a login with the same, verified email. Links the employee
 * the invitation names, or makes one with the name of the login.
 */
export async function acceptInvitation(userId: string, token: string, requestId: string, now: Date = new Date()) {
  const invitation = await openInvitation(token, now);
  if (!invitation) return refusal("NOT_FOUND", "link_invalid", "The invitation no longer works.");
  const user = await asSystem((tx) => tx.appUser.findUniqueOrThrow({ where: { id: userId }, select: { email: true, fullName: true, emailVerifiedAt: true } }));
  if (!user.emailVerifiedAt) return refusal("FORBIDDEN", "email_unverified", "Confirm your email first.");
  if (user.email !== invitation.email) return refusal("FORBIDDEN", "other_email", "The invitation is for another email.");

  const errors = await withTenant(invitation.tenantId, async (tx) => {
    const other = await tx.membership.findFirst({ where: { userId, id: { not: invitation.membershipId } }, select: { id: true } });
    if (other) return [{ code: "CONFLICT", reason: "already_member", message: "You are already a member of this company.", field: ["token"] }] satisfies UserError[];
    const scope: CommandScope = { tx, tenantId: invitation.tenantId, actor: { type: "member", id: invitation.membershipId }, requestId, now, can: () => true };
    await tx.membership.update({ where: { id: invitation.membershipId }, data: { userId, updatedAt: now } });
    const result = await transition(scope, { workflow: MEMBERSHIP, id: invitation.membershipId }, "invitation_accepted");
    if (!result.ok) throw new Error("An open invitation refused to be accepted", { cause: result.errors });
    const employee = await tx.employee.findFirst({ where: { membershipId: invitation.membershipId }, select: { id: true } });
    if (!employee) {
      await tx.employee.create({ data: { id: newId(), tenantId: invitation.tenantId, membershipId: invitation.membershipId, fullName: user.fullName, createdAt: now, updatedAt: now } });
    }
    await audit(scope, { action: "member.joined", entityType: "membership", entityId: invitation.membershipId });
    return [];
  });
  if (errors.length > 0) return { accountMembership: null, errors };
  await asSystem((tx) => tx.authToken.update({ where: { id: invitation.tokenId }, data: { usedAt: now, updatedAt: now } }));
  return {
    accountMembership: { id: invitation.membershipId, tenantSlug: invitation.tenantSlug, tenantName: invitation.tenantName, roleName: invitation.roleName, status: "ACTIVE" },
    errors: [],
  };
}

/**
 * Handler of a new or repeated invitation: queues the invitation email in account_message. It runs twice without a
 * second email, because the email is keyed by the event. An invitation that is no longer open gets no email.
 * Cost: one company transaction and one insert.
 */
export async function queueInvitationEmail(event: DomainEvent): Promise<void> {
  const eventId = typeof event.data.eventId === "string" ? event.data.eventId : null;
  const email = await withTenant(event.tenantId, async (tx) => {
    const membership = await tx.membership.findUnique({ where: { id: event.entity.id }, include: { tenant: { select: { legalName: true, status: true } } } });
    // No invitation email leaves for a company that is closing or deleted (#325).
    if (!membership || membership.status !== "invited" || membership.tenant.status !== SERVING_STATUS) return null;
    const step = eventId
      ? await tx.stateTransition.findFirst({ where: { eventId, entityType: MEMBERSHIP.machine, entityId: membership.id }, select: { actorId: true } })
      : null;
    const inviter = step?.actorId
      ? await tx.membership.findUnique({ where: { id: step.actorId }, select: { email: true, employees: { select: { fullName: true }, take: 1 }, user: { select: { fullName: true } } } })
      : null;
    return {
      to: membership.email,
      inviterName: inviter?.employees[0]?.fullName ?? inviter?.user?.fullName ?? inviter?.email ?? membership.tenant.legalName,
      companyName: membership.tenant.legalName,
      membershipId: membership.id,
    };
  });
  if (!email) return;
  await asSystem((tx) =>
    tx.accountMessage.createMany({
      data: [
        {
          id: newId(),
          email: email.to,
          template: "invitation",
          locale: LOCALE,
          payload: { inviterName: email.inviterName, companyName: email.companyName, membershipId: email.membershipId, tenantId: event.tenantId },
          dedupKey: `invitation:${event.id}`,
          createdAt: event.occurredAt,
          updatedAt: event.occurredAt,
        },
      ],
      skipDuplicates: true,
    }),
  );
}

/** Adds the handlers of this module to the event bus. The worker calls it once. */
export function registerTeamHandlers(bus: EventBus): void {
  for (const type of INVITATION_EVENTS) bus.on(type, queueInvitationEmail);
}
