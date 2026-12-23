import { randomBytes } from "node:crypto";
import { z } from "zod";
import { CUSTOMER_MESSAGES_SETTING, REMINDER_SETTINGS, switchOn } from "@/modules/company/settings";
import { invoiceFor } from "@/modules/finance/commands";
import { locationOfInvoice } from "@/modules/finance/billing";
import { UNPAID_STATUSES } from "@/modules/finance/rules";
import { defineCommand, ok, refusedWith, type CommandResult } from "@/platform/commands";
import type { Transaction } from "@/platform/db";
import type { DomainEvent, EventBus } from "@/platform/events";
import { newId } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { afterQuietHours, visitReminderAt } from "./quiet";
import { EMAIL, INVOICE_REMINDER_DAYS, INVOICE_REMINDER_TIME, PURPOSE_OF, TEMPLATES, TO_CUSTOMER, VISIT_REMINDER_HOURS, type Template } from "./rules";

// Planning the messages to customers (PILOT-B8). Events of visits and invoices make rows in `notification` with the time
// they are due; the worker (send.ts) checks each again just before sending and chooses the way then. Delivery of events
// is at least once and may be out of order, so each row has a key that the same event gives again, and sending checks
// the record as it is then.

/** What a planned message keeps besides its template: the facts it was made for, checked again at sending. */
export interface MessagePayload {
  /** 128 random bits: the Message-ID of the email, the same when it is sent again (decided). */
  ref: string;
  /** The start of the visit that the message was made for. */
  startsAt?: string;
  /** The due date of the invoice that a reminder was made for. */
  dueAt?: string;
  /** A reminder that a member asked for: it goes at once, whatever the date. */
  asked?: boolean;
}

/** The part of the key of a reminder that a member asked for. */
const ASKED_KEY = ":asked:";

/** Bytes of randomness of the ref of a message, as the Message-ID needs (decided: at least 128 bits). */
const REF_BYTES = 16;

interface Planned {
  template: Template;
  key: string;
  subject: { type: "appointment" | "invoice"; id: string };
  sendAfter: Date;
  payload: Omit<MessagePayload, "ref">;
}

/** Stores planned messages. A key that exists already, as from an event given twice, adds nothing. */
async function store(tx: Transaction, tenantId: string, customerId: string, planned: Planned[], now: Date): Promise<void> {
  if (planned.length === 0) return;
  await tx.notification.createMany({
    skipDuplicates: true,
    data: planned.map((message) => ({
      id: newId(),
      tenantId,
      recipientType: TO_CUSTOMER,
      recipientId: customerId,
      topic: PURPOSE_OF[message.template],
      // The way is chosen at sending; email until then, as most messages go.
      channel: EMAIL,
      template: message.template,
      payload: { ...message.payload, ref: randomBytes(REF_BYTES).toString("hex") },
      subjectType: message.subject.type,
      subjectId: message.subject.id,
      dedupKey: message.key,
      sendAfter: message.sendAfter,
      createdAt: now,
      updatedAt: now,
    })),
  });
}

/** Deletes the waiting messages of a template about a record, which are planned again from the record as it is now. */
async function forgetWaiting(tx: Transaction, template: Template, subjectId: string): Promise<void> {
  // A reminder that a member asked for stays: it is not planned from the record.
  await tx.notification.deleteMany({ where: { recipientType: TO_CUSTOMER, template, subjectId, sentAt: null, sendingAt: null, failedAt: null, NOT: { dedupKey: { contains: ASKED_KEY } } } });
}

/** The events of visits that tell the customer, and plan the reminders again. */
const VISIT_EVENTS = ["appointment.confirmed", "appointment.rescheduled", "appointment.cancelled"] as const;

/**
 * Plans the messages of a visit: visit-confirmed, visit-changed (only when the time moved, and not with `notify: false`),
 * visit-cancelled (not for a hold that was never confirmed), and the reminders 24 and 2 hours before. Automatic
 * messages wait for the end of the quiet hours. Nothing is planned while the company has messages off.
 * Cost: one read of the visit, one delete and one insert of messages, two reads of settings.
 */
export async function planVisitMessages(event: DomainEvent): Promise<void> {
  const now = event.occurredAt;
  await withTenant(event.tenantId, async (tx) => {
    const visit = await tx.appointment.findUnique({
      where: { id: event.entity.id },
      select: { id: true, status: true, startsAt: true, order: { select: { customerId: true } }, location: { select: { timeZone: true } } },
    });
    if (!visit?.order) return;
    await forgetWaiting(tx, TEMPLATES.visitReminder, visit.id);
    if (!(await switchOn(tx, CUSTOMER_MESSAGES_SETTING))) return;
    const zone = visit.location.timeZone;
    const subject = { type: "appointment" as const, id: visit.id };
    const startsAt = visit.startsAt.toISOString();
    const told = event.data.notify !== false;
    const planned: Planned[] = [];
    const soon = afterQuietHours(now, zone);
    if (event.type === "appointment.confirmed") planned.push({ template: TEMPLATES.visitConfirmed, key: `${TEMPLATES.visitConfirmed}:${visit.id}`, subject, sendAfter: soon, payload: {} });
    if (event.type === "appointment.rescheduled" && event.data.moved === true && told) {
      planned.push({ template: TEMPLATES.visitChanged, key: `${TEMPLATES.visitChanged}:${visit.id}:${String(event.data.eventId ?? event.id)}`, subject, sendAfter: soon, payload: { startsAt } });
    }
    if (event.type === "appointment.cancelled" && event.data.from !== "held") planned.push({ template: TEMPLATES.visitCancelled, key: `${TEMPLATES.visitCancelled}:${visit.id}`, subject, sendAfter: soon, payload: {} });
    if (visit.status === "scheduled" && (await switchOn(tx, REMINDER_SETTINGS.visits))) {
      for (const hours of VISIT_REMINDER_HOURS) {
        const at = visitReminderAt(visit.startsAt, hours, zone, now);
        if (at) planned.push({ template: TEMPLATES.visitReminder, key: `${TEMPLATES.visitReminder}:${visit.id}:${startsAt}:${hours}`, subject, sendAfter: at, payload: { startsAt } });
      }
    }
    await store(tx, event.tenantId, visit.order.customerId, planned, now);
  });
}

/**
 * Plans the reminders of an issued invoice: 3 days before its due date, on it, and 3, 7 and 14 days after, at
 * INVOICE_REMINDER_TIME in the zone of its location. A paid or voided invoice sends none: sending checks it again.
 * Cost: one read of the invoice and its location, one delete and one insert of messages, two reads of settings.
 */
export async function planInvoiceMessages(event: DomainEvent): Promise<void> {
  const now = event.occurredAt;
  await withTenant(event.tenantId, async (tx) => {
    const invoice = await tx.invoice.findUnique({ where: { id: event.entity.id }, select: { id: true, status: true, dueAt: true, orderId: true, customerId: true } });
    if (!invoice?.dueAt || !UNPAID_STATUSES.includes(invoice.status)) return;
    await forgetWaiting(tx, TEMPLATES.invoiceReminder, invoice.id);
    if (!(await switchOn(tx, CUSTOMER_MESSAGES_SETTING)) || !(await switchOn(tx, REMINDER_SETTINGS.invoices))) return;
    const zone = (await locationOfInvoice(tx, invoice.orderId)).timeZone;
    const due = dateInZone(invoice.dueAt, zone);
    const dueAt = invoice.dueAt.toISOString();
    const planned: Planned[] = INVOICE_REMINDER_DAYS.flatMap((days) => {
      const at = zonedToUtcOrThrow(addDays(due, days), INVOICE_REMINDER_TIME, zone);
      if (at < now) return [];
      return [{ template: TEMPLATES.invoiceReminder, key: `${TEMPLATES.invoiceReminder}:${invoice.id}:${dueAt}:${days}`, subject: { type: "invoice" as const, id: invoice.id }, sendAfter: at, payload: { dueAt } }];
    });
    await store(tx, event.tenantId, invoice.customerId, planned, now);
  });
}

/**
 * A reminder of an open invoice, asked for by a member. It goes at once, also in the quiet hours, because a person
 * asked for it. Refused while the company has messages to customers off.
 */
export const remindInvoice = defineCommand({
  name: "invoice.remind",
  permission: "invoice.manage",
  input: z.object({ id: z.uuid(), version: z.number().int().nullish() }),
  async run(scope, input): Promise<CommandResult<{ id: string }>> {
    const found = await invoiceFor(scope, input.id, input.version, "invoice.manage");
    if (!found.invoice) return found.refusal!;
    const { invoice } = found;
    if (!UNPAID_STATUSES.includes(invoice.status)) return refusedWith({ id: invoice.id }, { code: "INVALID_TRANSITION", message: "Only an open invoice gets a reminder." });
    if (!(await switchOn(scope.tx, CUSTOMER_MESSAGES_SETTING))) {
      return refusedWith({ id: invoice.id }, { code: "GUARD_FAILED", reason: "messages_off", message: "Messages to customers are off for this company." });
    }
    await store(
      scope.tx,
      scope.tenantId,
      invoice.customerId,
      [{ template: TEMPLATES.invoiceReminder, key: `${TEMPLATES.invoiceReminder}:${invoice.id}${ASKED_KEY}${newId()}`, subject: { type: "invoice", id: invoice.id }, sendAfter: scope.now, payload: { asked: true } }],
      scope.now,
    );
    return ok({ id: invoice.id });
  },
});

/** Adds the handlers of this module to the event bus. The worker calls it once. */
export function registerMessageHandlers(bus: EventBus): void {
  for (const type of VISIT_EVENTS) bus.on(type, planVisitMessages);
  bus.on("invoice.issued", planInvoiceMessages);
}
