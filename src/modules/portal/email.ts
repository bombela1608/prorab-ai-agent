import { randomInt } from "node:crypto";
import { hashToken, newToken } from "@/modules/identity/secrets";
import { emailSenderFor, oneLine } from "@/platform/email";
import { platformUrl } from "@/platform/hosts";
import { asSystem, withTenant } from "@/platform/tenancy";
import { t } from "@/ui/messages";
import { SIGN_IN_CODE_DIGITS, SIGN_IN_LINK_MINUTES, SIGN_IN_PAGE } from "./rules";

// The email `customer-sign-in` of PILOT-B7: a link and a code to the portal of one company. The worker sends it from
// account_message (src/modules/identity/send-messages.ts); the token and the code are made only here, at sending.

/** A code of SIGN_IN_CODE_DIGITS digits, with leading zeros. */
const newCode = () => String(randomInt(0, 10 ** SIGN_IN_CODE_DIGITS)).padStart(SIGN_IN_CODE_DIGITS, "0");

/** The address of the page of the link on the host of the company. */
export function signInUrl(slug: string, token: string): string {
  const platform = platformUrl();
  return `${platform.protocol}//${slug}.${platform.host}${SIGN_IN_PAGE}/${token}`;
}

/**
 * Sends the sign-in email of the token row `tokenId`, through the sender of the company (the fake for the demo).
 * Returns the id of the email service, or null when the link has ended meanwhile, as when a newer one was asked for:
 * then nothing is sent. Cost: one system update, one read of the name of the company.
 */
export async function sendSignInEmail(message: { tokenId: string; email: string; tenantId: string; slug: string }, now: Date): Promise<{ messageId: string } | null> {
  const token = newToken();
  const code = newCode();
  const made = await asSystem((tx) =>
    tx.authToken.updateMany({ where: { id: message.tokenId, usedAt: null, expiresAt: { gt: now } }, data: { tokenHash: hashToken(token), codeHash: hashToken(code), updatedAt: now } }),
  );
  if (made.count !== 1) return null;
  const company = await withTenant(message.tenantId, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: message.tenantId }, select: { legalName: true } });
    const branding = await tx.tenantBranding.findUnique({ where: { tenantId: message.tenantId }, select: { displayName: true } });
    return oneLine(branding?.displayName || tenant.legalName);
  });
  const values = { company, code, link: signInUrl(message.slug, token), minutes: SIGN_IN_LINK_MINUTES };
  const sender = await emailSenderFor(message.tenantId);
  return sender.send({ to: message.email, fromName: company, subject: t("emails.customer-sign-in.subject", values), text: t("emails.customer-sign-in.body", values) });
}
