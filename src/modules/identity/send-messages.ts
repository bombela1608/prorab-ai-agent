import { config } from "@/platform/config";
import { emailSender, type Email, type EmailSender } from "@/platform/email";
import { RETRY_DELAYS_MS } from "@/platform/events/postgres";
import { log } from "@/platform/log";
import { asSystem } from "@/platform/tenancy";
import { t, type MessageKey } from "@/ui/messages";
import { hasLink, LINKS, type MessagePayload, type Template } from "./messages";
import { sendSignInEmail } from "@/modules/portal/email";
import { INVITATION_DAYS } from "@/modules/team/rules";
import { RESET_LINK_HOURS, VERIFY_LINK_HOURS } from "./rules";
import { hashToken, newToken } from "./secrets";
import { HOUR_MS } from "@/platform/time/units";

/**
 * How long a worker holds the account emails it claimed. One claim takes a batch of MESSAGE_BATCH, sent one after
 * another without renewing the hold, so it covers the whole batch on a slow mail service: about 15 s for each email.
 * A shorter hold let another worker send the end of the batch again, with a new link that ended the first one. After a
 * dead worker, its emails go out this much later. Not the hold of events, which jobs renew while they run.
 */
export const ACCOUNT_MESSAGE_LEASE_MS = 5 * 60_000;

// The worker sends the emails of account_message, with the repeats of MVP-B5. A link gets its token only here, and
// the token row has the id of the email, so the link of a changed email finds its new address in the payload.

/** Emails sent in one round. */
export const MESSAGE_BATCH = 20;

const HOURS_PER_DAY = 24;
const LINK_HOURS: Record<keyof typeof LINKS, number> = {
  "verify-email": VERIFY_LINK_HOURS,
  "reset-password": RESET_LINK_HOURS,
  invitation: INVITATION_DAYS * HOURS_PER_DAY,
};

interface Row {
  id: string;
  email: string;
  template: Template;
  payload: MessagePayload;
  user_id: string | null;
  attempts: number;
  created_at: Date;
}

/** The text of an email in the message files, with the link and the names filled in. */
export function renderEmail(template: Template, to: string, values: { link?: string; fullName?: string; hours?: number; inviterName?: string; companyName?: string }): Email {
  const hours = values.hours ?? 0;
  const fill = {
    link: values.link ?? "",
    name: values.fullName ?? "",
    hours,
    days: hours / HOURS_PER_DAY,
    person: values.inviterName ?? "",
    company: values.companyName ?? "",
    appName: t("common.appName"),
  };
  return { to, subject: t(`emails.${template}.subject` as MessageKey, fill), text: t(`emails.${template}.body` as MessageKey, fill) };
}

/**
 * Claims the next batch of waiting emails. The hold starts at the clock, not at `now` of the round: the worker takes
 * `now` before it fires the timers, so a slow round would otherwise shorten the hold.
 */
async function claim(now: Date): Promise<Row[]> {
  const lease = new Date(Math.max(now.getTime(), Date.now()) + ACCOUNT_MESSAGE_LEASE_MS);
  return asSystem(
    (tx) => tx.$queryRaw<Row[]>`
      update account_message set next_attempt_at = ${lease}
      where id in (
        select id from account_message
        where sent_at is null and failed_at is null and (next_attempt_at is null or next_attempt_at <= ${now})
        order by created_at limit ${MESSAGE_BATCH} for update skip locked
      )
      returning id, email, template, payload, user_id, attempts, created_at`,
  );
}

/** The subject of the token of a link: the login, or for an invitation the membership in its company. */
function subjectOf(row: Row & { template: keyof typeof LINKS }) {
  if (row.template === "invitation") {
    return { subjectType: "membership", subjectId: row.payload.membershipId!, tenantId: row.payload.tenantId! };
  }
  return { subjectType: "app_user", subjectId: row.user_id!, tenantId: null };
}

/**
 * Makes the token of the link of an email. Older links of the same kind and subject stop working. The order is that of
 * the emails, not of sending: a link of a login whose email has a newer one of the same kind is made already expired,
 * because two workers can send them in either order, unless the newer one failed for good. Each link of a sign-up sets
 * its own password, so this matters.
 */
async function makeLink(row: Row & { template: keyof typeof LINKS }, now: Date): Promise<string> {
  const { purpose, page } = LINKS[row.template];
  const subject = subjectOf(row);
  const token = newToken();
  await asSystem(async (tx) => {
    // Only links of a login: user_id names the subject. An invitation belongs to a membership and keeps the old rule.
    // A newer email that failed for good brings no link, so it leaves this one working.
    const newer =
      subject.subjectType === "app_user" &&
      (await tx.accountMessage.count({
        where: {
          userId: row.user_id,
          template: row.template,
          failedAt: null,
          OR: [{ createdAt: { gt: row.created_at } }, { createdAt: row.created_at, id: { gt: row.id } }],
        },
      })) > 0;
    if (!newer) {
      await tx.authToken.updateMany({
        where: { purpose, subjectType: subject.subjectType, subjectId: subject.subjectId, usedAt: null, expiresAt: { gt: now } },
        data: { expiresAt: now, updatedAt: now },
      });
    }
    const expiresAt = newer ? now : new Date(now.getTime() + LINK_HOURS[row.template] * HOUR_MS);
    await tx.authToken.deleteMany({ where: { id: row.id } });
    await tx.authToken.create({ data: { id: row.id, tokenHash: hashToken(token), purpose, ...subject, expiresAt, createdAt: now, updatedAt: now } });
  });
  const back = row.template === "verify-email" && row.payload.next ? `?next=${encodeURIComponent(row.payload.next)}` : "";
  return `${config().APP_URL}${page}/${token}${back}`;
}

async function failed(row: Row, error: unknown, now: Date): Promise<void> {
  const attempts = row.attempts + 1;
  const message = error instanceof Error ? error.message : String(error);
  const gaveUp = attempts > RETRY_DELAYS_MS.length;
  // A row that another worker sent meanwhile stays sent.
  await asSystem((tx) =>
    tx.accountMessage.updateMany({
      where: { id: row.id, sentAt: null },
      data: gaveUp
        ? { attempts, failedAt: now, nextAttemptAt: null, error: message, updatedAt: now }
        : { attempts, nextAttemptAt: new Date(now.getTime() + RETRY_DELAYS_MS[attempts - 1]), error: message, updatedAt: now },
    }),
  );
  if (gaveUp) log.error("Account email failed for good", { messageId: row.id, template: row.template, attempts });
  else log.warn("Account email failed, tried again later", { messageId: row.id, template: row.template, attempts });
}

/** Sends the waiting emails of logins. Returns how many it handled. Cost: one claim, and per email two or three statements. */
export async function sendAccountMessages(now: Date, sender: EmailSender = emailSender()): Promise<number> {
  const rows = await claim(now);
  for (const row of rows) {
    try {
      if (row.template === "customer-sign-in") {
        // The email of a customer of a company: its own sender, link and code (PILOT-B7). An ended link sends nothing.
        const sent = await sendSignInEmail({ tokenId: row.id, email: row.email, tenantId: row.payload.tenantId!, slug: row.payload.slug! }, now);
        await asSystem((tx) =>
          tx.accountMessage.updateMany({ where: { id: row.id, sentAt: null }, data: { sentAt: new Date(), providerRef: sent?.messageId ?? null, nextAttemptAt: null, error: null, updatedAt: new Date() } }),
        );
        continue;
      }
      const link = hasLink(row.template) ? await makeLink(row as Row & { template: keyof typeof LINKS }, now) : undefined;
      const hours = hasLink(row.template) ? LINK_HOURS[row.template] : undefined;
      const { messageId } = await sender.send(renderEmail(row.template, row.email, { link, hours, ...row.payload }));
      // Only a row that no one marked as sent: a worker whose hold ran out may have sent it as well.
      await asSystem((tx) =>
        tx.accountMessage.updateMany({ where: { id: row.id, sentAt: null }, data: { sentAt: new Date(), providerRef: messageId, nextAttemptAt: null, error: null, updatedAt: new Date() } }),
      );
    } catch (error) {
      await failed(row, error, now);
    }
  }
  return rows.length;
}
