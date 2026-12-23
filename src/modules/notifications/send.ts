import { config } from "@/platform/config";
import { emailSender, emailSenderFor, type Email, type EmailSender } from "@/platform/email";
import { errorReporter } from "@/platform/error-reporter";
import { RETRY_DELAYS_MS } from "@/platform/events/postgres";
import { errorFields, log } from "@/platform/log";
import { asSystem, withTenant } from "@/platform/tenancy";
import { t } from "@/ui/messages";
import { candidates, channelsOf, EMAIL, toldOf } from "./notify";
import { titleOf } from "./queries";
import { isTopic } from "./topics";

// The worker sends the emails of notices (PILOT-B10). app_system may not read company tables, so it goes through the
// companies one after another, as the cleaning does. Before each email it checks again that the member may be told.

/**
 * How long a worker holds the emails it claimed, through sending_at. One claim takes NOTIFICATION_EMAIL_BATCH emails,
 * sent one after another, so it covers the batch on a slow mail service: about 15 s for each email. After a dead
 * worker, its emails go out this much later.
 */
export const NOTIFICATION_EMAIL_LEASE_MS = 5 * 60_000;

/** Emails of one company sent in one round, so one busy company does not hold back the others. */
export const NOTIFICATION_EMAIL_BATCH = 20;

/** The error of an email to a member who may no longer be told. It is not sent again. */
export const NOT_TOLD = "The member may no longer be told of this.";

interface Row {
  id: string;
  recipient_id: string;
  topic: string;
  payload: Record<string, string | number>;
  subject_type: string | null;
  subject_id: string | null;
  attempts: number;
}

/**
 * Claims the due emails of the company to members: none sent, none given up, and none held by another worker. Messages
 * to customers have their own worker (src/modules/messages).
 */
async function claim(tenantId: string, now: Date): Promise<Row[]> {
  const leaseEnded = new Date(now.getTime() - NOTIFICATION_EMAIL_LEASE_MS);
  return withTenant(
    tenantId,
    (tx) => tx.$queryRaw<Row[]>`
      update notification set sending_at = ${now}
      where id in (
        select id from notification
        where channel = 'email' and recipient_type = 'membership' and sent_at is null and failed_at is null and send_after <= ${now}
          and (sending_at is null or sending_at <= ${leaseEnded})
        order by send_after limit ${NOTIFICATION_EMAIL_BATCH} for update skip locked
      )
      returning id, recipient_id, topic, payload, subject_type, subject_id, attempts`,
  );
}

/**
 * The email of a notice, or null if the member may no longer get it: they left or lost the permission, the record left
 * their range, or they switched email off for the topic after the notice was made.
 */
async function emailOf(tenantId: string, slug: string, row: Row): Promise<Email | null> {
  if (!isTopic(row.topic)) return null;
  const topic = row.topic;
  return withTenant(tenantId, async (tx) => {
    const subject = row.subject_type && row.subject_id ? { type: row.subject_type, id: row.subject_id, label: "" } : null;
    const [member] = await toldOf(tx, { topic, subject }, await candidates(tx, { id: row.recipient_id }));
    if (!member) return null;
    const chosen = await tx.notificationPreference.findFirst({ where: { membershipId: row.recipient_id, topic }, select: { channels: true } });
    if (!channelsOf(topic, chosen?.channels).includes(EMAIL)) return null;
    const title = titleOf(topic, row.payload);
    const link = `${config().APP_URL}/t/${slug}`;
    return { to: member.email, subject: title, text: t("notifications.email.body", { person: member.name, title, appName: t("common.appName"), link }) };
  });
}

async function failed(tenantId: string, row: Row, error: unknown, now: Date): Promise<void> {
  const attempts = row.attempts + 1;
  const message = error instanceof Error ? error.message : String(error);
  const gaveUp = attempts > RETRY_DELAYS_MS.length;
  // A row that another worker sent meanwhile stays sent.
  await withTenant(tenantId, (tx) =>
    tx.notification.updateMany({
      where: { id: row.id, sentAt: null },
      data: gaveUp
        ? { attempts, failedAt: now, sendingAt: null, error: message, updatedAt: now }
        : { attempts, sendAfter: new Date(now.getTime() + RETRY_DELAYS_MS[attempts - 1]), sendingAt: null, error: message, updatedAt: now },
    }),
  );
  if (gaveUp) log.error("Notification email failed for good", { tenantId, notificationId: row.id, topic: row.topic, attempts });
  else log.warn("Notification email failed, tried again later", { tenantId, notificationId: row.id, topic: row.topic, attempts });
}

/** Sends the due emails of one company. Returns how many it handled. */
async function sendForCompany(company: { id: string; slug: string }, now: Date, sender: EmailSender): Promise<number> {
  const rows = await claim(company.id, now);
  for (const row of rows) {
    try {
      const email = await emailOf(company.id, company.slug, row);
      if (!email) {
        await withTenant(company.id, (tx) =>
          tx.notification.updateMany({ where: { id: row.id, sentAt: null }, data: { failedAt: now, sendingAt: null, error: NOT_TOLD, updatedAt: now } }),
        );
        continue;
      }
      await sender.send(email);
      // Only a row that no one marked as sent: a worker whose hold ran out may have sent it as well.
      await withTenant(company.id, (tx) =>
        tx.notification.updateMany({ where: { id: row.id, sentAt: null }, data: { sentAt: new Date(), error: null, updatedAt: new Date() } }),
      );
    } catch (error) {
      await failed(company.id, row, error, now);
    }
  }
  return rows.length;
}

/**
 * Sends the due emails of notices in every company, at most NOTIFICATION_EMAIL_BATCH per company. A failed send is
 * tried again after RETRY_DELAYS_MS, then given up with failed_at and the error. Returns how many emails it handled.
 * `only` limits the round to one company, for tests that move the clock.
 * A copy of the demo company always sends with the fake of emailSenderFor, also when a sender is given.
 * Cost: the list of companies, then per company one claiming update, and per email about four short transactions.
 */
export async function sendNotificationEmails(now: Date, sender?: EmailSender, only: { tenantId?: string } = {}): Promise<number> {
  const companies = await asSystem((tx) =>
    tx.tenant.findMany({ where: only.tenantId ? { id: only.tenantId } : {}, select: { id: true, slug: true, isDemo: true }, orderBy: { id: "asc" } }),
  );
  let handled = 0;
  for (const company of companies) {
    // One company that fails, as with a lock or a timeout, must not stop the emails of the others.
    try {
      handled += await sendForCompany(company, now, company.isDemo ? await emailSenderFor(company.id) : (sender ?? emailSender()));
    } catch (error) {
      log.warn("Notification emails of a company failed, tried again next round", { tenantId: company.id, ...errorFields(error) });
      errorReporter().report(error, { tenantId: company.id });
    }
  }
  return handled;
}
