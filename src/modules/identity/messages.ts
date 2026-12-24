import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import { ADDRESS_EMAILS_PER_HOUR } from "./rules";
import { HOUR_MS } from "@/platform/time/units";

// Emails to a login wait in account_message; the worker sends them (send-messages.ts). A row with a link holds the kind
// of link and the login, and for a sign-up the hash of its password: the worker makes the token when it sends.
// See MVP-B3 in docs/milestones/mvp/backend.md.

/** The emails of a login, as in the table of MVP-B3. */
export const TEMPLATES = ["verify-email", "already-registered", "reset-password", "password-changed", "email-changed", "invitation", "customer-sign-in"] as const;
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

/**
 * Emails that anyone can cause to an address: a link asked for with the address, and "already registered". They share
 * ADDRESS_EMAILS_PER_HOUR. Invitations are sent by members of a company and do not count against the person.
 */
const LIMITED_TEMPLATES: readonly Template[] = ["verify-email", "reset-password", "already-registered"];

/** The language of the emails in the MVP. */
const LOCALE = "en-US";

/** Values of the text of an email. `newEmail` marks the link of a changed email. */
export interface MessagePayload {
  fullName?: string;
  newEmail?: string;
  /**
   * The link of a sign-up: the Argon2id hash of the password that this sign-up chose. The button of the link asks for
   * this password and sets it, so only who chose it can confirm with it. Never part of the text.
   */
  secretHash?: string;
  /** An invitation: who invited, to which company, and the membership and company of its link. */
  inviterName?: string;
  companyName?: string;
  membershipId?: string;
  tenantId?: string;
  /** The link of a sign-up: the page of the app to open after confirming, as safeReturnTo allows it (#169). */
  next?: string;
  /** The sign-in of a customer (PILOT-B7): the address of the company; the id of the email is that of its token. */
  slug?: string;
}

/**
 * Queues an email. One of LIMITED_TEMPLATES stays within ADDRESS_EMAILS_PER_HOUR per address; above that nothing is
 * queued, and the caller answers the same. Returns true if the email was queued.
 */
export async function queueMessage(
  tx: Transaction,
  message: { template: Template; email: string; userId: string; payload?: MessagePayload },
  now: Date,
): Promise<boolean> {
  if (LIMITED_TEMPLATES.includes(message.template)) {
    const recent = await tx.accountMessage.count({
      where: { email: message.email, template: { in: [...LIMITED_TEMPLATES] }, createdAt: { gt: new Date(now.getTime() - HOUR_MS) } },
    });
    if (recent >= ADDRESS_EMAILS_PER_HOUR) return false;
  }
  const id = newId();
  await tx.accountMessage.create({
    data: { id, email: message.email, template: message.template, locale: LOCALE, payload: { ...message.payload }, dedupKey: id, userId: message.userId, createdAt: now, updatedAt: now },
  });
  return true;
}
