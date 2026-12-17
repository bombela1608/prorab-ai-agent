import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import { LINK_EMAILS_PER_HOUR } from "./rules";

// Emails to a login wait in account_message; the worker sends them (send-messages.ts). A row with a link holds only
// the kind of link and the login: the worker makes the token when it sends. See MVP-B3 in docs/milestones/mvp/backend.md.

/** The emails of a login, as in the table of MVP-B3. */
export const TEMPLATES = ["verify-email", "already-registered", "reset-password", "password-changed", "email-changed", "invitation"] as const;
export type Template = (typeof TEMPLATES)[number];

/** The link of an email: the purpose of its token in auth_token, and the page it opens. */
export const LINKS = {
  "verify-email": { purpose: "verify_email", page: "/account/verify" },
  "reset-password": { purpose: "reset_password", page: "/account/reset" },
  // The link of an invitation belongs to the membership, not to a login: see MVP-B4.
  invitation: { purpose: "invitation", page: "/account/invite" },
} as const satisfies Partial<Record<Template, { purpose: string; page: string }>>;

export type LinkTemplate = keyof typeof LINKS;

export const hasLink = (template: Template): template is LinkTemplate => template in LINKS;

/** The language of the emails in the MVP. */
const LOCALE = "en-US";
const HOUR_MS = 3_600_000;

/** Values of the text of an email. `newEmail` marks the link of a changed email. */
export interface MessagePayload {
  fullName?: string;
  newEmail?: string;
  /** An invitation: who invited, to which company, and the membership and company of its link. */
  inviterName?: string;
  companyName?: string;
  membershipId?: string;
  tenantId?: string;
}

/**
 * Queues an email. One with a link stays within LINK_EMAILS_PER_HOUR per address; above that nothing is queued, and
 * the caller answers the same. Returns true if the email was queued.
 */
export async function queueMessage(
  tx: Transaction,
  message: { template: Template; email: string; userId: string; payload?: MessagePayload },
  now: Date,
): Promise<boolean> {
  if (hasLink(message.template)) {
    const recent = await tx.accountMessage.count({
      // Invitations are sent by members of a company and do not count against the person's own links.
      where: { email: message.email, template: { in: Object.keys(LINKS).filter((key) => key !== "invitation") }, createdAt: { gt: new Date(now.getTime() - HOUR_MS) } },
    });
    if (recent >= LINK_EMAILS_PER_HOUR) return false;
  }
  const id = newId();
  await tx.accountMessage.create({
    data: { id, email: message.email, template: message.template, locale: LOCALE, payload: { ...message.payload }, dedupKey: id, userId: message.userId, createdAt: now, updatedAt: now },
  });
  return true;
}
