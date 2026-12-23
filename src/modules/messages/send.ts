import { documentBranding } from "@/modules/branding/documents";
import { CUSTOMER_MESSAGES_SETTING, REMINDER_SETTINGS, switchOn } from "@/modules/company/settings";
import { notify } from "@/modules/notifications";
import { locationOfInvoice } from "@/modules/finance/billing";
import { mainEmail } from "@/modules/finance/sending";
import { UNPAID_STATUSES } from "@/modules/finance/rules";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { EmailNotSentError, emailSender, emailSenderFor, oneLine, type EmailSender } from "@/platform/email";
import { errorReporter } from "@/platform/error-reporter";
import { RETRY_DELAYS_MS } from "@/platform/events/postgres";
import { platformUrl } from "@/platform/hosts";
import { linkFor, linkUrl, signLink } from "@/platform/links";
import { errorFields, log } from "@/platform/log";
import { SMS_MAX_LENGTH, SmsNotSentError, smsSender, smsSenderFor, type SmsSender } from "@/platform/sms";
import { asSystem, SERVING_STATUS, withTenant } from "@/platform/tenancy";
import { dateInZone } from "@/platform/time/zones";
import { formatCalendarDate, formatMoment, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { mayReach } from "./consent";
import { afterQuietHours } from "./quiet";
import type { MessagePayload } from "./plan";
import { EMAIL, MESSAGE_BATCH, MESSAGE_ERRORS, MESSAGE_LEASE_MS, PURPOSE_OF, SMS, TEMPLATES, UNSUBSCRIBE_LINK_END, type Template } from "./rules";

// The worker sends the messages to customers (PILOT-B8). app_system may not read company tables, so it goes through the
// companies one after another, as the emails of notices do. Before each message it reads the record again: a message
// about a moved, cancelled or paid record is dropped, and the way is chosen from the consents and contacts of now.
// A message is sent once: sending_at is set before the call to the service. A row whose hold ran out without sent_at was
// cut off between sending and saving; for an SMS the worker first asks the service whether it left, and an email goes
// again with the same Message-ID, which mail programs show once.

interface Row {
  id: string;
  recipient_id: string;
  template: string;
  payload: MessagePayload;
  subject_type: string | null;
  subject_id: string | null;
  attempts: number;
  /** sending_at before this claim: set when an earlier worker was cut off. */
  was_sending: Date | null;
}

/** Claims the due messages of the company to customers: none sent, none given up, and none held by another worker. */
async function claim(tenantId: string, now: Date): Promise<Row[]> {
  const leaseEnded = new Date(now.getTime() - MESSAGE_LEASE_MS);
  return withTenant(
    tenantId,
    (tx) => tx.$queryRaw<Row[]>`
      with due as (
        select id, sending_at from notification
        where recipient_type = 'customer' and sent_at is null and failed_at is null and send_after <= ${now}
          and (sending_at is null or sending_at <= ${leaseEnded})
        order by send_after limit ${MESSAGE_BATCH} for update skip locked
      )
      update notification n set sending_at = ${now} from due where n.id = due.id
      returning n.id, n.recipient_id, n.template, n.payload, n.subject_type, n.subject_id, n.attempts, due.sending_at as was_sending`,
  );
}

/** What a message says: a subject and text for email, a short text for SMS, and whether it can be ended by a link. */
interface Texts {
  subject: string;
  text: string;
  sms: string;
  /** A reminder: its email carries the unsubscribe link and headers. */
  reminder: boolean;
  /** The zone of the location that serves the record, for the quiet hours. */
  zone: string;
}

interface Company {
  id: string;
  slug: string;
}

const isTemplate = (value: string): value is Template => (Object.values(TEMPLATES) as string[]).includes(value);

/** The address of the unsubscribe link of a customer (decided: no end, signed as the links of PILOT-B4). */
export function unsubscribeLink(company: Company, customerId: string, linkVersion: number): string | null {
  const token = signLink({ tenantId: company.id, kind: "unsubscribe", recordId: customerId, linkVersion, expiresAt: UNSUBSCRIBE_LINK_END });
  return token ? linkUrl(company.slug, "unsubscribe", token) : null;
}

/**
 * The text of an SMS with the link of its record, or without it when both do not fit in SMS_MAX_LENGTH: a signed link is
 * long, and a long name of a company can push it over. The email of the same message keeps the link.
 */
function smsText(key: `sms.${Template}`, values: Record<string, string>, link: string | null): string {
  const full = t(key, { ...values, link: link ?? "" }).trim();
  return full.length <= SMS_MAX_LENGTH ? full : t(key, { ...values, link: "" }).trim();
}

const withLink = (link: string | null) => (link ? `\n\n${t("emails.customer.linkLine", { link })}` : "");

/**
 * The texts of a message as the record is now, or null when it no longer applies: a visit moved since, cancelled or
 * passed; an invoice paid, voided or with another due date; or a switch of the company turned off.
 */
async function textsOf(tx: Transaction, company: Company, row: Row, template: Template, now: Date): Promise<Texts | null> {
  const brand = await documentBranding(tx, company.id);
  const name = oneLine(brand.name);
  if (template === TEMPLATES.invoiceReminder) {
    if (!row.payload.asked && !(await switchOn(tx, REMINDER_SETTINGS.invoices))) return null;
    const invoice = await tx.invoice.findUnique({ where: { id: row.subject_id! }, select: { id: true, number: true, status: true, balance: true, currency: true, dueAt: true, orderId: true } });
    if (!invoice?.dueAt || !UNPAID_STATUSES.includes(invoice.status) || invoice.balance <= BigInt(0)) return null;
    if (!row.payload.asked && invoice.dueAt.toISOString() !== row.payload.dueAt) return null;
    const zone = (await locationOfInvoice(tx, invoice.orderId)).timeZone;
    const values = { company: name, number: invoice.number ?? "", amount: formatMoney(invoice.balance, invoice.currency), due: formatCalendarDate(dateInZone(invoice.dueAt, zone)) };
    const link = await linkFor(tx, company, "i", invoice.id, now);
    return { subject: t("emails.customer.invoice-reminder.subject", values), text: t("emails.customer.invoice-reminder.body", values) + withLink(link), sms: smsText("sms.invoice-reminder", values, link), reminder: true, zone };
  }
  const visit = await tx.appointment.findUnique({ where: { id: row.subject_id! }, select: { id: true, status: true, startsAt: true, location: { select: { timeZone: true } } } });
  if (!visit) return null;
  const startsAt = visit.startsAt.toISOString();
  const values = { company: name, when: formatMoment(startsAt, visit.location.timeZone, "en-US", now.getTime()) };
  if (template === TEMPLATES.visitCancelled) {
    if (visit.status !== "cancelled") return null;
    return { subject: t("emails.customer.visit-cancelled.subject", values), text: t("emails.customer.visit-cancelled.body", values), sms: smsText("sms.visit-cancelled", values, null), reminder: false, zone: visit.location.timeZone };
  }
  if (visit.status !== "scheduled") return null;
  if (row.payload.startsAt && row.payload.startsAt !== startsAt) return null;
  if (template === TEMPLATES.visitReminder && (visit.startsAt <= now || !(await switchOn(tx, REMINDER_SETTINGS.visits)))) return null;
  const link = await linkFor(tx, company, "v", visit.id, now);
  return {
    subject: t(`emails.customer.${template}.subject`, values),
    text: t(`emails.customer.${template}.body`, values) + withLink(link),
    sms: smsText(`sms.${template}`, values, link),
    reminder: template === TEMPLATES.visitReminder,
    zone: visit.location.timeZone,
  };
}

/** One message ready to go on one way. */
type Ready =
  | { channel: typeof SMS; to: string; from: string; body: string }
  | { channel: typeof EMAIL; to: string; fromName: string; subject: string; text: string; unsubscribeUrl?: string };

/**
 * The way of a message: SMS if the customer allowed it for this purpose, the company has an approved number and the
 * customer a phone; otherwise email, if allowed and not bounced. Null when no way is left: "not reached".
 */
async function chooseWay(tx: Transaction, company: Company, row: Row, template: Template, texts: Texts): Promise<Ready | null> {
  const purpose = PURPOSE_OF[template];
  const customerId = row.recipient_id;
  if (await mayReach(tx, customerId, purpose, SMS)) {
    const number = await tx.channelAccount.findFirst({ where: { kind: SMS, registration: "approved", active: true, address: { not: null } }, select: { address: true } });
    const phone = await tx.customerContact.findFirst({ where: { customerId, kind: "phone" }, orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }], select: { valueNormalized: true } });
    if (number?.address && phone) return { channel: SMS, to: phone.valueNormalized, from: number.address, body: texts.sms };
  }
  if (!(await mayReach(tx, customerId, purpose, EMAIL))) return null;
  const to = await mainEmail(tx, customerId);
  if (!to) return null;
  const brand = await documentBranding(tx, company.id);
  const customer = texts.reminder ? await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { linkVersion: true } }) : null;
  const unsubscribe = customer ? unsubscribeLink(company, customerId, customer.linkVersion) : null;
  return {
    channel: EMAIL,
    to,
    fromName: brand.name,
    subject: texts.subject,
    text: unsubscribe ? `${texts.text}\n\n${t("emails.customer.unsubscribeLine", { link: unsubscribe })}` : texts.text,
    ...(unsubscribe ? { unsubscribeUrl: unsubscribe } : {}),
  };
}

/** The Message-ID of a message: its random ref at the host of the company, the same at every attempt. */
const messageIdOf = (company: Company, row: Row) => `<${row.payload.ref}@${company.slug}.${platformUrl().host}>`;

interface Senders {
  email: EmailSender;
  sms: SmsSender;
}

const done = (tx: Transaction, row: Row, data: Record<string, unknown>) => tx.notification.updateMany({ where: { id: row.id, sentAt: null }, data: { ...data, updatedAt: new Date() } });

/**
 * When a message may go, at or after `at`: outside the quiet hours of its zone, unless a member asked for it, which goes
 * at once (PILOT-B8).
 */
/** Why a customer was not reached: no way to reach them is left, or the service refused the last attempt. */
type NotReached = "no_channel" | "refused";

const allowedAt = (row: Row, at: Date, zone: string): Date => (row.payload.asked ? at : afterQuietHours(at, zone));

/**
 * Tells the office that a customer was not reached: message_failed to those who may change the visit, or the invoice
 * (PILOT-B10). A refused send has the message as the cause, so a worker that runs again tells no one twice. A customer
 * with no way left has the record as the cause, so the confirmation, the change and the reminders of one visit give
 * one notice. Cost: those of notify.
 */
async function tellNotReached(tx: Transaction, tenantId: string, row: Row, now: Date, why: NotReached): Promise<void> {
  if (!row.subject_type || !row.subject_id) return;
  const customer = await tx.customer.findUnique({ where: { id: row.recipient_id }, select: { displayName: true } });
  const name = customer?.displayName || t("notifications.customer");
  const cause = why === "no_channel" ? `${row.subject_type}:${row.subject_id}:${MESSAGE_ERRORS.noChannel}` : row.id;
  const context: RequestContext = { tenantId, actor: { type: "system", id: null }, requestId: row.id, now, can: () => true };
  await notify(tx, context, { topic: "message_failed", subject: { type: row.subject_type, id: row.subject_id, label: name }, cause, values: { name } });
}

/**
 * A failed send: tried again after RETRY_DELAYS_MS, and never in the quiet hours; then given up with provider_error. The
 * service said it did not send.
 */
async function failed(tenantId: string, row: Row, error: unknown, now: Date, zone: string): Promise<void> {
  const attempts = row.attempts + 1;
  const gaveUp = attempts > RETRY_DELAYS_MS.length;
  await withTenant(tenantId, async (tx) => {
    const changed = await done(
      tx,
      row,
      gaveUp
        ? { attempts, failedAt: now, sendingAt: null, error: MESSAGE_ERRORS.providerError }
        : { attempts, sendAfter: allowedAt(row, new Date(now.getTime() + RETRY_DELAYS_MS[attempts - 1]), zone), sendingAt: null, error: MESSAGE_ERRORS.providerError },
    );
    if (gaveUp && changed.count > 0) await tellNotReached(tx, tenantId, row, now, "refused");
  });
  log.warn(gaveUp ? "Customer message failed for good" : "Customer message failed, tried again later", { tenantId, notificationId: row.id, template: row.template, attempts, ...errorFields(error) });
}

/** Sends one claimed message. */
async function sendOne(company: Company, row: Row, now: Date, senders: Senders): Promise<void> {
  if (!isTemplate(row.template)) throw new Error(`Unknown template of a customer message: ${row.template}`);
  const template = row.template;
  const prepared = await withTenant(company.id, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: company.id }, select: { status: true } });
    const texts = tenant.status === SERVING_STATUS && (await switchOn(tx, CUSTOMER_MESSAGES_SETTING)) ? await textsOf(tx, company, row, template, now) : null;
    // A message that no longer applies is not a message: it is deleted, as if it was never planned.
    if (!texts) {
      await tx.notification.deleteMany({ where: { id: row.id, sentAt: null } });
      return null;
    }
    // A message that comes due in the quiet hours, as after a backlog or a worker that was down, waits for the morning.
    // It is not an attempt. A message that an earlier worker was cut off on keeps that mark, so the morning asks the
    // service first.
    const allowed = allowedAt(row, now, texts.zone);
    if (allowed > now) {
      await tx.notification.updateMany({ where: { id: row.id, sentAt: null }, data: { sendAfter: allowed, sendingAt: row.was_sending, updatedAt: new Date() } });
      return null;
    }
    const ready = await chooseWay(tx, company, row, template, texts);
    if (!ready) {
      if ((await done(tx, row, { failedAt: now, sendingAt: null, error: MESSAGE_ERRORS.noChannel })).count > 0) await tellNotReached(tx, company.id, row, now, "no_channel");
      return null;
    }
    // The way is kept before sending, so the cut-off check below asks the right service.
    await tx.notification.update({ where: { id: row.id }, data: { channel: ready.channel } });
    return { ...ready, zone: texts.zone };
  });
  if (!prepared) return;
  try {
    await deliver(company, row, prepared, senders);
  } catch (error) {
    // Only a refusal of the service means nothing left. Any other error, as one while saving, keeps sending_at: after
    // the hold the next worker asks the service first.
    if (error instanceof SmsNotSentError || error instanceof EmailNotSentError) await failed(company.id, row, error, now, prepared.zone);
    else throw error;
  }
}

/** Sends one prepared message on its way and saves that it left. */
async function deliver(company: Company, row: Row, prepared: Ready, senders: Senders): Promise<void> {
  if (prepared.channel === SMS) {
    // Cut off after the call: the service knows whether the SMS left, by our ref.
    const left = row.was_sending ? await senders.sms.find(row.id) : null;
    const { providerRef } = left ?? (await senders.sms.send({ to: prepared.to, from: prepared.from, body: prepared.body, ref: row.id }));
    await withTenant(company.id, (tx) => done(tx, row, { sentAt: new Date(), providerRef, error: null }));
    return;
  }
  const { messageId } = await senders.email.send({
    to: prepared.to,
    fromName: prepared.fromName,
    subject: prepared.subject,
    text: prepared.text,
    unsubscribeUrl: prepared.unsubscribeUrl,
    messageId: messageIdOf(company, row),
  });
  await withTenant(company.id, (tx) => done(tx, row, { sentAt: new Date(), providerRef: messageId, error: null }));
}

/** Sends the due messages of one company. Returns how many it handled. */
async function sendForCompany(company: Company, now: Date, senders: Senders): Promise<number> {
  const rows = await claim(company.id, now);
  for (const row of rows) {
    try {
      await sendOne(company, row, now, senders);
    } catch (error) {
      log.warn("Customer message cut off, checked after the hold", { tenantId: company.id, notificationId: row.id, ...errorFields(error) });
    }
  }
  return rows.length;
}

/**
 * Sends the due messages to customers in every company, at most MESSAGE_BATCH per company. `only` limits the round to
 * one company, for tests that move the clock. A copy of the demo company always sends with its fakes.
 * Cost: the list of companies, then per company one claiming update, and per message about six short reads and two
 * updates.
 */
export async function sendCustomerMessages(now: Date, senders: Partial<Senders> = {}, only: { tenantId?: string } = {}): Promise<number> {
  const companies = await asSystem((tx) =>
    tx.tenant.findMany({ where: only.tenantId ? { id: only.tenantId } : {}, select: { id: true, slug: true, isDemo: true }, orderBy: { id: "asc" } }),
  );
  let handled = 0;
  for (const company of companies) {
    try {
      const own = company.isDemo ? { email: await emailSenderFor(company.id), sms: await smsSenderFor(company.id) } : { email: senders.email ?? emailSender(), sms: senders.sms ?? smsSender() };
      handled += await sendForCompany(company, now, own);
    } catch (error) {
      log.warn("Customer messages of a company failed, tried again next round", { tenantId: company.id, ...errorFields(error) });
      errorReporter().report(error, { tenantId: company.id });
    }
  }
  return handled;
}

