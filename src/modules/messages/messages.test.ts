import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { GET as unsubscribePageRoute, POST as unsubscribeRoute } from "@/app/unsubscribe/[token]/route";
import { sendNotificationEmails } from "@/modules/notifications";
import { cancelAppointment, confirmAppointment, holdAppointment, rescheduleAppointment } from "@/modules/schedule/commands";
import { executeCommand } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import { createDatabase } from "@/platform/db";
import type { Email, EmailSender } from "@/platform/email";
import { createFakeEmailSender, type FakeEmailSender } from "@/platform/email/fake";
import type { DomainEvent } from "@/platform/events";
import { platformUrl } from "@/platform/hosts";
import { newId } from "@/platform/ids";
import { t } from "@/ui/messages";
import { createFakeSmsSender, type FakeSmsSender } from "@/platform/sms/fake";
import type { SmsSender } from "@/platform/sms";
import { DAY_MS, MINUTE_MS } from "@/platform/time/units";
import { addDays, zonedToUtcOrThrow } from "@/platform/time/zones";
import { createdWith } from "../../../test/history";
import { contextOf, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { planInvoiceMessages, planVisitMessages, remindInvoice } from "./plan";
import { afterQuietHours } from "./quiet";
import { MESSAGE_LEASE_MS } from "./rules";
import { RETRY_DELAYS_MS } from "@/platform/events/postgres";
import { sendCustomerMessages } from "./send";

// PILOT-B8 part 1: messages of the system to customers by email, and by SMS through the fake. Done when 1, 2 and 5;
// done when 3 for reminders and confirmations (STOP itself comes with the answers by SMS).

const owner = createDatabase(inject("ownerDatabaseUrl"));
/** The zone of the companies of test/staff.ts. */
const ZONE = "America/Chicago";
const ALL_DAY = [{ from: "00:00", to: "24:00" }];

let founder: TestLogin;
let alpha: { id: string; slug: string };
let locationId: string;
let mail: FakeEmailSender;
let texts: FakeSmsSender;

const local = (date: string, time: string) => zonedToUtcOrThrow(date, time, ZONE);
/**
 * A time to send at whose retry after the hold of a stopped worker is still outside the quiet hours. Otherwise the retry
 * waits for the morning, and a run between 20:54 and 21:00 in ZONE failed (02:54 to 03:00 UTC in winter).
 */
function sendAtWithRetry(at: Date): Date {
  const retry = new Date(at.getTime() + MESSAGE_LEASE_MS + 2 * MINUTE_MS);
  const allowed = afterQuietHours(retry, ZONE);
  return allowed > retry ? new Date(allowed.getTime() + MINUTE_MS) : at;
}
const uniqueEmail = (name: string) => `${name}-${newId()}@customer.example`;
let numbers = 0;
/** A number of the range 555-01xx, never given out, different for each customer. */
const uniquePhone = () => `+1312555${String(1000 + (++numbers % 9000)).padStart(4, "0")}`;

async function contextAt(now: Date): Promise<RequestContext> {
  return { ...(await contextOf(alpha.id, founder)), now };
}

async function customer(name: string, contacts: { email?: string; phone?: string } = {}): Promise<string> {
  const id = newId();
  await owner.customer.create({ data: { id, tenantId: alpha.id, displayName: name } });
  if (contacts.email) await owner.customerContact.create({ data: { id: newId(), tenantId: alpha.id, customerId: id, kind: "email", value: contacts.email, valueNormalized: contacts.email, isPrimary: true } });
  if (contacts.phone) await owner.customerContact.create({ data: { id: newId(), tenantId: alpha.id, customerId: id, kind: "phone", value: contacts.phone, valueNormalized: contacts.phone, isPrimary: true } });
  return id;
}

/** A confirmed order of the customer, so its visits are confirmed one by one. */
async function orderOf(customerId: string): Promise<string> {
  const id = newId();
  await createdWith(owner, { tenantId: alpha.id, entityType: "sales_order", id, status: "confirmed" }, owner.salesOrder.create({
    data: { id, tenantId: alpha.id, number: `SO-${id.slice(-8)}`, customerId, locationId, status: "confirmed", subtotal: BigInt(10_000), taxTotal: BigInt(0), total: BigInt(10_000), currency: "USD", createdByType: "system" },
  }));
  return id;
}

const delivered = new Set<string>();

/** Gives the new events of a record to the handler, as the worker does. Returns how many. */
async function deliver(entityId: string, handler: (event: DomainEvent) => Promise<void>): Promise<number> {
  const events = await owner.outboxEvent.findMany({ where: { tenantId: alpha.id, entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  let count = 0;
  for (const row of events.filter((entry) => !delivered.has(entry.id))) {
    const payload = row.payload as { occurredAt: string; data: Record<string, unknown> };
    await handler({ id: row.id, type: row.eventType, tenantId: row.tenantId, occurredAt: new Date(payload.occurredAt), entity: { type: row.entityType, id: row.entityId }, data: payload.data });
    delivered.add(row.id);
    count += 1;
  }
  return count;
}

async function run<Input>(command: Parameters<typeof executeCommand<Input, { id: string }>>[0], now: Date, input: Input): Promise<string> {
  const result = await executeCommand(command, await contextAt(now), input, { idempotencyKey: newId() });
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.value.id;
}

/** A visit of an hour, held and confirmed at `now`, with its events handled. */
async function visit(orderId: string, startsAt: Date, now: Date): Promise<string> {
  // Each visit its own employee, so visits of the tests never take the same time of one person.
  const employeeId = newId();
  await owner.employee.create({ data: { id: employeeId, tenantId: alpha.id, fullName: "Eli Employee" } });
  const id = await run(holdAppointment, now, { input: { orderId, kind: "ON_PREMISES", startsAt, endsAt: new Date(startsAt.getTime() + 60 * MINUTE_MS), locationId, employeeIds: [employeeId] } });
  await run(confirmAppointment, now, { id });
  await deliver(id, planVisitMessages);
  return id;
}

const send = (now: Date, senders: { email?: EmailSender; sms?: SmsSender } = {}) => sendCustomerMessages(now, { email: mail, sms: texts, ...senders }, { tenantId: alpha.id });
const emailsTo = (to: string) => mail.sent.filter((email) => email.to === to);
const waiting = (subjectId: string, template: string) =>
  owner.notification.findMany({ where: { tenantId: alpha.id, subjectId, template, sentAt: null, failedAt: null }, orderBy: { sendAfter: "asc" } });

async function setting(key: string, value: boolean) {
  await owner.tenantSetting.upsert({ where: { tenantId_key: { tenantId: alpha.id, key } }, create: { id: newId(), tenantId: alpha.id, key, value }, update: { value } });
}

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Mona Messages");
  alpha = await createStaffCompany(owner, founder);
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: alpha.id } })).id;
  const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));
  await owner.location.update({ where: { id: locationId }, data: { businessHours: { weekly, exceptions: [] } } });
  mail = createFakeEmailSender();
  texts = createFakeSmsSender();
  // Off by default until the owner agrees; these tests switch it on.
  await setting("messages.send", true);
});

describe("the switch of the company", () => {
  it("is off by default, and then plans no message", async () => {
    const otto = await createLogin(owner, "Otto Off");
    const other = await createStaffCompany(owner, otto);
    expect((await staff(other.slug, otto.cookie, "{ settings { key value } }")).data?.settings).toContainEqual({ key: "messages.send", value: false });
    await setting("messages.send", false);
    const email = uniqueEmail("off");
    const visitId = await visit(await orderOf(await customer("Olga Off", { email })), new Date(Date.now() + 3 * DAY_MS), new Date());
    expect(await owner.notification.count({ where: { tenantId: alpha.id, subjectId: visitId } })).toBe(0);
    await setting("messages.send", true);
  });
});

// Done when 2, on both days when the clock changes.
describe.each([
  ["spring", "2027-03-14"],
  ["autumn", "2027-11-07"],
])("a visit at 08:15 on the day the clock changes in %s", (_season, day) => {
  it("moved twice and cancelled tells the customer each time and sends no reminder", async () => {
    const email = uniqueEmail("dst");
    const orderId = await orderOf(await customer("Dana Daylight", { email }));
    const start = local(day, "08:15");
    const t0 = local(addDays(day, -3), "10:00");
    const visitId = await visit(orderId, start, t0);

    // 24 hours before is in the quiet hours on the spring day (07:15), so it waits for 08:00; 2 hours before (06:15) would
    // move to 08:00, 15 minutes before the visit, so it is dropped.
    const reminders = await waiting(visitId, "visit-reminder");
    const dayBefore = new Date(start.getTime() - DAY_MS);
    const expected = dayBefore < local(addDays(day, -1), "08:00") ? local(addDays(day, -1), "08:00") : dayBefore;
    expect(reminders.map((row) => row.sendAfter)).toEqual([expected]);
    await send(new Date(t0.getTime() + MINUTE_MS));

    const t1 = local(addDays(day, -2), "10:00");
    await run(rescheduleAppointment, t1, { id: visitId, startsAt: local(day, "10:00"), endsAt: local(day, "11:00") });
    await deliver(visitId, planVisitMessages);
    // At 10:00 the reminder 2 hours before goes at 08:00 sharp, the end of the quiet hours.
    expect((await waiting(visitId, "visit-reminder")).map((row) => row.sendAfter)).toEqual([new Date(local(day, "10:00").getTime() - DAY_MS), local(day, "08:00")]);
    await send(new Date(t1.getTime() + MINUTE_MS));

    const t2 = local(addDays(day, -2), "11:00");
    await run(rescheduleAppointment, t2, { id: visitId, startsAt: start, endsAt: new Date(start.getTime() + 60 * MINUTE_MS) });
    await deliver(visitId, planVisitMessages);
    await send(new Date(t2.getTime() + MINUTE_MS));

    // Cancelled at 07:00 the day before: in the quiet hours, so the message waits until 08:00; the reminder is gone.
    const t3 = local(addDays(day, -1), "07:00");
    await run(cancelAppointment, t3, { id: visitId, reason: "The customer is away" });
    await deliver(visitId, planVisitMessages);
    expect(await waiting(visitId, "visit-reminder")).toEqual([]);
    await send(new Date(t3.getTime() + MINUTE_MS));
    expect(emailsTo(email).map((sent) => sent.subject)).toHaveLength(3);
    await send(local(addDays(day, -1), "08:00"));
    await send(local(day, "09:00"));

    const subjects = emailsTo(email).map((sent) => sent.subject);
    expect(subjects).toHaveLength(4);
    expect(subjects[0]).toMatch(/^Your visit with .+ on .+08:15$/);
    expect(subjects[1]).toMatch(/^New time for your visit with .+: .+10:00$/);
    expect(subjects[2]).toMatch(/^New time for your visit with .+: .+08:15$/);
    expect(subjects[3]).toMatch(/^Your visit with .+ is cancelled$/);
    expect(emailsTo(email).some((sent) => sent.subject.startsWith("Reminder"))).toBe(false);
  });
});

describe("sending", () => {
  it("does not tell the customer of a move with notify: false, and still reminds them at the new time", async () => {
    const email = uniqueEmail("quiet");
    const now = new Date();
    const visitId = await visit(await orderOf(await customer("Nia Notify", { email })), new Date(now.getTime() + 3 * DAY_MS), now);
    await run(rescheduleAppointment, now, { id: visitId, startsAt: new Date(now.getTime() + 4 * DAY_MS), endsAt: new Date(now.getTime() + 4 * DAY_MS + 60 * MINUTE_MS), notify: false });
    await deliver(visitId, planVisitMessages);
    expect(await owner.notification.count({ where: { subjectId: visitId, template: "visit-changed" } })).toBe(0);
    expect((await waiting(visitId, "visit-reminder")).length).toBeGreaterThan(0);
  });

  // Done when 1.
  it("sends an SMS once when the worker stops between sending and saving", async () => {
    const phone = uniquePhone();
    const customerId = await customer("Sam Sms", { email: uniqueEmail("sms"), phone });
    await owner.consent.create({ data: { id: newId(), tenantId: alpha.id, customerId, purpose: "service", channel: "sms", grantedAt: new Date(), evidence: "Said yes on the phone" } });
    await owner.channelAccount.create({ data: { id: newId(), tenantId: alpha.id, kind: "sms", name: "Office", address: uniquePhone(), registration: "approved" } });
    const now = new Date();
    const visitId = await visit(await orderOf(customerId), new Date(now.getTime() + 3 * DAY_MS), now);
    const [row] = await waiting(visitId, "visit-confirmed");
    const sendAt = sendAtWithRetry(new Date(Math.max(row.sendAfter!.getTime(), now.getTime()) + MINUTE_MS));
    const stopping: SmsSender = {
      find: (ref) => texts.find(ref),
      async send(sms) {
        const sent = await texts.send(sms);
        void sent;
        throw new Error("The worker stopped");
      },
    };
    await send(sendAt, { sms: stopping });
    expect((await owner.notification.findUniqueOrThrow({ where: { id: row.id } })).sentAt).toBeNull();
    // Within the hold of the stopped worker nobody takes it.
    await send(new Date(sendAt.getTime() + MINUTE_MS));
    await send(new Date(sendAt.getTime() + MESSAGE_LEASE_MS + MINUTE_MS));
    const stored = await owner.notification.findUniqueOrThrow({ where: { id: row.id } });
    expect(stored.sentAt).not.toBeNull();
    expect(stored.channel).toBe("sms");
    expect(texts.sent.filter((sms) => sms.ref === row.id)).toHaveLength(1);
    expect(stored.providerRef).toBe(texts.sent.find((sms) => sms.ref === row.id)!.providerRef);
    expect(texts.sent.find((sms) => sms.ref === row.id)!.body).toMatch(/^.+: your visit is booked for /);
    expect(texts.sent.find((sms) => sms.ref === row.id)!.body.length).toBeLessThanOrEqual(320);
  });

  // Done when 1.
  it("sends an email again with the same Message-ID when the worker stopped after sending it", async () => {
    const email = uniqueEmail("again");
    const now = new Date();
    const visitId = await visit(await orderOf(await customer("Ada Again", { email })), new Date(now.getTime() + 3 * DAY_MS), now);
    const [row] = await waiting(visitId, "visit-confirmed");
    const sendAt = sendAtWithRetry(new Date(Math.max(row.sendAfter!.getTime(), now.getTime()) + MINUTE_MS));
    const stopping: EmailSender = {
      close: async () => undefined,
      async send(message: Email) {
        await mail.send(message);
        throw new Error("The worker stopped");
      },
    };
    await send(sendAt, { email: stopping });
    await send(new Date(sendAt.getTime() + MESSAGE_LEASE_MS + MINUTE_MS));
    const ids = emailsTo(email).map((sent) => sent.messageId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    // At least 128 random bits before the host of the company.
    expect(ids[0]).toMatch(new RegExp(`^<[0-9a-f]{32}@${alpha.slug}\\.${platformUrl().host.replaceAll(".", "\\.")}>$`));
  });

  // Done when 3, for what part 1 sends.
  it("sends a reminder and a confirmation by email when the customer withdrew SMS", async () => {
    const email = uniqueEmail("stop");
    const customerId = await customer("Stu Stop", { email, phone: uniquePhone() });
    await owner.consent.create({ data: { id: newId(), tenantId: alpha.id, customerId, purpose: "service", channel: "sms", grantedAt: new Date(Date.now() - DAY_MS), evidence: "Booked in the chat" } });
    await owner.consent.create({ data: { id: newId(), tenantId: alpha.id, customerId, purpose: "service", channel: "sms", withdrawnAt: new Date(), evidence: "STOP" } });
    const now = new Date();
    const start = new Date(now.getTime() + 3 * DAY_MS);
    const visitId = await visit(await orderOf(customerId), start, now);
    const due = await owner.notification.findMany({ where: { subjectId: visitId } });
    for (const row of due) await send(new Date(Math.max(row.sendAfter!.getTime(), now.getTime()) + MINUTE_MS));
    const channels = (await owner.notification.findMany({ where: { subjectId: visitId, sentAt: { not: null } } })).map((row) => row.channel);
    expect(channels.length).toBeGreaterThanOrEqual(2);
    expect(new Set(channels)).toEqual(new Set(["email"]));
  });

  it("stores no_channel when the customer cannot be reached, and lists it in customerMessages", async () => {
    const now = new Date();
    const customerId = await customer("Nora Nowhere");
    const visitId = await visit(await orderOf(customerId), new Date(now.getTime() + 3 * DAY_MS), now);
    const [row] = await waiting(visitId, "visit-confirmed");
    await send(new Date(Math.max(row.sendAfter!.getTime(), now.getTime()) + MINUTE_MS));
    const answer = await staff(alpha.slug, founder.cookie, "query($subject: SubjectInput!) { customerMessages(subject: $subject) { template channel state error } }", {
      subject: { type: "APPOINTMENT", id: visitId },
    });
    expect(answer.data?.customerMessages).toContainEqual({ template: "visit-confirmed", channel: null, state: "FAILED", error: "no_channel" });
    expect(answer.data?.customerMessages).toContainEqual({ template: "visit-reminder", channel: "EMAIL", state: "WAITING", error: null });
  });

  // PILOT-B10: message_failed tells the office, once, when a customer is not reached.
  it("tells the office once when a customer cannot be reached, or when the service refused the last attempt", async () => {
    const now = new Date();
    const notices = (subjectId: string) => owner.notification.findMany({ where: { tenantId: alpha.id, topic: "message_failed", subjectId, recipientType: "membership" } });
    const nowhere = await visit(await orderOf(await customer("Nell Nowhere")), new Date(now.getTime() + 3 * DAY_MS), now);
    const [unreachable] = await waiting(nowhere, "visit-confirmed");
    const at = new Date(Math.max(unreachable.sendAfter!.getTime(), now.getTime()) + MINUTE_MS);
    await send(at);
    const [told] = await notices(nowhere);
    expect(told).toMatchObject({ subjectType: "appointment", channel: "in_app", payload: { name: "Nell Nowhere", subjectLabel: "Nell Nowhere" } });
    await send(new Date(at.getTime() + MINUTE_MS));
    expect(await notices(nowhere)).toHaveLength(1);
    // The reminders of the same visit fail too, and tell no one again.
    const reminders = await waiting(nowhere, "visit-reminder");
    expect(reminders.length).toBeGreaterThan(0);
    await owner.notification.updateMany({ where: { id: { in: reminders.map((r) => r.id) } }, data: { sendAfter: at } });
    await send(new Date(at.getTime() + 2 * MINUTE_MS));
    expect(await owner.notification.count({ where: { id: { in: reminders.map((r) => r.id) }, error: "no_channel" } })).toBe(reminders.length);
    expect(await notices(nowhere)).toHaveLength(1);

    const email = uniqueEmail("refused");
    const refused = await visit(await orderOf(await customer("Rita Refused", { email })), new Date(now.getTime() + 3 * DAY_MS), now);
    const [last] = await waiting(refused, "visit-confirmed");
    // The last attempt: the service refuses it, so it is given up.
    await owner.notification.update({ where: { id: last.id }, data: { attempts: RETRY_DELAYS_MS.length } });
    mail.failNext();
    await send(new Date(Math.max(last.sendAfter!.getTime(), now.getTime()) + MINUTE_MS));
    expect(await owner.notification.findUniqueOrThrow({ where: { id: last.id } })).toMatchObject({ error: "provider_error", failedAt: expect.any(Date) });
    expect(await notices(refused)).toHaveLength(1);
  });

  it("names a customer that is gone \"A customer\"", async () => {
    const now = new Date();
    const visitId = await visit(await orderOf(await customer("Gone Gail")), new Date(now.getTime() + 3 * DAY_MS), now);
    const [row] = await waiting(visitId, "visit-confirmed");
    await owner.notification.update({ where: { id: row.id }, data: { recipientId: newId() } });
    await send(new Date(Math.max(row.sendAfter!.getTime(), now.getTime()) + MINUTE_MS));
    const [told] = await owner.notification.findMany({ where: { tenantId: alpha.id, topic: "message_failed", subjectId: visitId, recipientType: "membership" } });
    expect(told).toMatchObject({ payload: { name: t("notifications.customer"), subjectLabel: t("notifications.customer") } });
  });

  it("leaves messages to customers to their own worker, not to the emails of notices", async () => {
    const now = new Date();
    const visitId = await visit(await orderOf(await customer("Will Worker", { email: uniqueEmail("worker") })), new Date(now.getTime() + 3 * DAY_MS), now);
    const [row] = await waiting(visitId, "visit-confirmed");
    await sendNotificationEmails(new Date(row.sendAfter!.getTime() + DAY_MS), createFakeEmailSender(), { tenantId: alpha.id });
    expect(await owner.notification.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ sendingAt: null, failedAt: null, error: null });
  });
});

// Quiet hours at the time of sending (review of #667): a message never goes between 21:00 and 08:00 local, also after a
// backlog, a worker that was down or a retry.
describe("quiet hours when sending", () => {
  /** A confirmation of a new visit, due at `due`. */
  async function confirmation(name: string, due: Date) {
    const email = uniqueEmail(name);
    const now = new Date();
    const visitId = await visit(await orderOf(await customer(name, { email })), new Date(now.getTime() + 3 * DAY_MS), now);
    const [row] = await waiting(visitId, "visit-confirmed");
    await owner.notification.update({ where: { id: row.id }, data: { sendAfter: due } });
    return { email, id: row.id };
  }

  it("keeps a message that comes due at night until 08:00, without counting an attempt", async () => {
    const day = addDays(new Date().toISOString().slice(0, 10), 10);
    const { email, id } = await confirmation("Late Lou", local(day, "20:30"));
    await send(local(day, "23:10"));
    expect(emailsTo(email)).toEqual([]);
    expect(await owner.notification.findUniqueOrThrow({ where: { id } })).toMatchObject({ sendAfter: local(addDays(day, 1), "08:00"), sendingAt: null, attempts: 0, sentAt: null });
    await send(local(addDays(day, 1), "07:59"));
    expect(emailsTo(email)).toEqual([]);
    await send(local(addDays(day, 1), "08:01"));
    expect(emailsTo(email)).toHaveLength(1);
  });

  it("counts 08:00 on the day the clock changes", async () => {
    // 2027-03-14: the clock of Chicago goes from 02:00 to 03:00, so 08:00 is 13:00 UTC, not 14:00.
    const { email, id } = await confirmation("Spring Sue", local("2027-03-13", "20:45"));
    await send(local("2027-03-13", "22:30"));
    expect(emailsTo(email)).toEqual([]);
    expect((await owner.notification.findUniqueOrThrow({ where: { id } })).sendAfter).toEqual(new Date("2027-03-14T13:00:00Z"));
  });

  it("tries a failed send again only outside the quiet hours", async () => {
    const day = addDays(new Date().toISOString().slice(0, 10), 11);
    const { email, id } = await confirmation("Retry Rae", local(day, "20:50"));
    // The fourth attempt waits an hour: from 20:55 that would be 21:55.
    const attempts = RETRY_DELAYS_MS.indexOf(60 * 60_000);
    await owner.notification.update({ where: { id }, data: { attempts } });
    mail.failNext();
    await send(local(day, "20:55"));
    const stored = await owner.notification.findUniqueOrThrow({ where: { id } });
    expect(stored).toMatchObject({ attempts: attempts + 1, sentAt: null, failedAt: null });
    expect(stored.sendAfter).toEqual(local(addDays(day, 1), "08:00"));
    expect(emailsTo(email)).toEqual([]);
  });
});

// The switch is read again for each message (review of #667): one planned while it was on never goes once it is off.
describe("the switch turned off after planning", () => {
  it("sends nothing, retries included, and drops the planned messages", async () => {
    const email = uniqueEmail("off");
    const now = new Date();
    const visitId = await visit(await orderOf(await customer("Otto Off", { email })), new Date(now.getTime() + 3 * DAY_MS), now);
    const planned = await owner.notification.findMany({ where: { subjectId: visitId, recipientType: "customer" } });
    expect(planned.length).toBeGreaterThanOrEqual(2);
    // One of them failed once and waits for its retry.
    await owner.notification.update({ where: { id: planned[0].id }, data: { attempts: 1, error: "provider_error" } });
    await setting("messages.send", false);
    try {
      const sms = createFakeSmsSender();
      for (const row of planned) await send(new Date(Math.max(row.sendAfter!.getTime(), now.getTime()) + 7 * DAY_MS), { sms });
      expect(emailsTo(email)).toEqual([]);
      expect(sms.sent).toEqual([]);
      expect(await owner.notification.count({ where: { subjectId: visitId, recipientType: "customer" } })).toBe(0);
    } finally {
      await setting("messages.send", true);
    }
  });
});

// A copy of the demo company sends only through the fakes of the demo (PILOT-B11), whatever the worker is given.
describe("a copy of the demo company", () => {
  it("never sends through the senders of the worker", async () => {
    const demoFounder = await createLogin(owner, "Dee Demo");
    const demo = await createStaffCompany(owner, demoFounder);
    await owner.tenant.update({ where: { id: demo.id }, data: { isDemo: true } });
    await owner.tenantSetting.create({ data: { id: newId(), tenantId: demo.id, key: "messages.send", value: true } });
    const demoLocation = (await owner.location.findFirstOrThrow({ where: { tenantId: demo.id } })).id;
    const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));
    await owner.location.update({ where: { id: demoLocation }, data: { businessHours: { weekly, exceptions: [] } } });
    const customerId = newId();
    await owner.customer.create({ data: { id: customerId, tenantId: demo.id, displayName: "Dana Demo" } });
    const email = uniqueEmail("demo");
    await owner.customerContact.create({ data: { id: newId(), tenantId: demo.id, customerId, kind: "email", value: email, valueNormalized: email, isPrimary: true } });
    const orderId = newId();
    await createdWith(owner, { tenantId: demo.id, entityType: "sales_order", id: orderId, status: "confirmed" }, owner.salesOrder.create({
      data: { id: orderId, tenantId: demo.id, number: `SO-${orderId.slice(-8)}`, customerId, locationId: demoLocation, status: "confirmed", subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), currency: "USD", createdByType: "system" },
    }));
    const employeeId = newId();
    await owner.employee.create({ data: { id: employeeId, tenantId: demo.id, fullName: "Eve Employee" } });
    const now = new Date();
    const context = { ...(await contextOf(demo.id, demoFounder)), now };
    const startsAt = new Date(now.getTime() + 3 * DAY_MS);
    const held = await executeCommand(holdAppointment, context, { input: { orderId, kind: "ON_PREMISES", startsAt, endsAt: new Date(startsAt.getTime() + 60 * MINUTE_MS), locationId: demoLocation, employeeIds: [employeeId] } }, { idempotencyKey: newId() });
    if (!held.ok) throw new Error(JSON.stringify(held.errors));
    const visitId = held.value.id;
    expect((await executeCommand(confirmAppointment, context, { id: visitId }, { idempotencyKey: newId() })).ok).toBe(true);
    const events = await owner.outboxEvent.findMany({ where: { tenantId: demo.id, entityId: visitId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    for (const row of events) {
      const payload = row.payload as { occurredAt: string; data: Record<string, unknown> };
      await planVisitMessages({ id: row.id, type: row.eventType, tenantId: row.tenantId, occurredAt: new Date(payload.occurredAt), entity: { type: row.entityType, id: row.entityId }, data: payload.data });
    }
    const [row] = await owner.notification.findMany({ where: { tenantId: demo.id, subjectId: visitId, template: "visit-confirmed" } });
    const injected = { email: createFakeEmailSender(), sms: createFakeSmsSender() };
    await sendCustomerMessages(new Date(Math.max(row.sendAfter!.getTime(), now.getTime()) + MINUTE_MS), injected, { tenantId: demo.id });
    expect((await owner.notification.findUniqueOrThrow({ where: { id: row.id } })).sentAt).not.toBeNull();
    expect(injected.email.sent).toEqual([]);
    expect(injected.sms.sent).toEqual([]);
  });
});

// Done when 5.
describe("the unsubscribe link", () => {
  const request = (url: string, method: "GET" | "POST") => {
    const address = new URL(url);
    return new Request(url, { method, headers: { host: address.host }, ...(method === "POST" ? { body: "List-Unsubscribe=One-Click" } : {}) });
  };
  const tokenOf = (url: string) => ({ params: Promise.resolve({ token: new URL(url).pathname.split("/").at(-1)! }) });

  it("stops the next reminder by email; opening it stops nothing; confirmations still come", async () => {
    const email = uniqueEmail("unsub");
    const customerId = await customer("Una Unsub", { email });
    const now = new Date();
    const orderId = await orderOf(customerId);
    const first = await visit(orderId, new Date(now.getTime() + 2 * DAY_MS), now);
    for (const row of await owner.notification.findMany({ where: { subjectId: first }, orderBy: { sendAfter: "asc" } })) await send(new Date(Math.max(row.sendAfter!.getTime(), now.getTime()) + MINUTE_MS));
    const reminder = emailsTo(email).find((sent) => sent.subject.startsWith("Reminder"))!;
    expect(reminder.unsubscribeUrl).toBeTruthy();
    expect(reminder.text).toContain(reminder.unsubscribeUrl);
    const link = reminder.unsubscribeUrl!;
    expect(new URL(link).host).toBe(`${alpha.slug}.${platformUrl().host}`);
    // The confirmation has no link to stop it.
    expect(emailsTo(email).find((sent) => sent.subject.startsWith("Your visit"))!.unsubscribeUrl).toBeUndefined();

    const opened = await unsubscribePageRoute(request(link, "GET"), tokenOf(link));
    expect(opened.status).toBe(200);
    expect(await opened.text()).toContain("<form method=\"post\">");
    expect(await owner.consent.count({ where: { customerId } })).toBe(0);

    expect((await unsubscribeRoute(request(link, "POST"), tokenOf(link))).status).toBe(200);
    expect((await unsubscribeRoute(request(link, "POST"), tokenOf(link))).status).toBe(200);
    expect(await owner.consent.findMany({ where: { customerId }, select: { purpose: true, channel: true, withdrawnAt: true } })).toEqual([
      { purpose: "reminder", channel: "email", withdrawnAt: expect.any(Date) },
    ]);

    const before = emailsTo(email).length;
    const second = await visit(orderId, new Date(now.getTime() + 5 * DAY_MS), now);
    for (const row of await owner.notification.findMany({ where: { subjectId: second }, orderBy: { sendAfter: "asc" } })) await send(new Date(Math.max(row.sendAfter!.getTime(), now.getTime()) + MINUTE_MS));
    const later = emailsTo(email).slice(before).map((sent) => sent.subject);
    expect(later).toHaveLength(1);
    expect(later[0]).toMatch(/^Your visit with /);
    const reminders = await owner.notification.findMany({ where: { subjectId: second, template: "visit-reminder" } });
    expect(reminders.every((row) => row.error === "no_channel")).toBe(true);
  });

  it("answers not found on another host and for a token that was changed", async () => {
    const link = `${platformUrl().protocol}//${alpha.slug}.${platformUrl().host}/unsubscribe/abc.def`;
    expect((await unsubscribeRoute(request(link, "POST"), tokenOf(link))).status).toBe(404);
    const appLink = `${platformUrl().protocol}//${platformUrl().host}/unsubscribe/abc.def`;
    expect((await unsubscribePageRoute(request(appLink, "GET"), tokenOf(appLink))).status).toBe(404);
  });
});

describe("invoices", () => {
  async function invoiceOf(customerId: string, dueAt: Date) {
    const id = newId();
    await createdWith(owner, { tenantId: alpha.id, entityType: "invoice", id, status: "open" }, owner.invoice.create({
      data: { id, tenantId: alpha.id, number: `INV-${id.slice(-8)}`, customerId, kind: "final", status: "open", issuedAt: new Date(), dueAt, subtotal: BigInt(5_000), taxTotal: BigInt(0), total: BigInt(5_000), balance: BigInt(5_000), currency: "USD" },
    }));
    return id;
  }
  const issued = (id: string, now: Date): DomainEvent => ({ id: newId(), type: "invoice.issued", tenantId: alpha.id, occurredAt: now, entity: { type: "invoice", id }, data: { from: "draft", to: "open" } });

  it("plans reminders 3 days before, on and after the due date, and drops them when the invoice is paid", async () => {
    const email = uniqueEmail("invoice");
    const now = local("2027-04-01", "12:00");
    const due = local("2027-04-10", "00:00");
    const id = await invoiceOf(await customer("Ivy Invoice", { email }), due);
    await planInvoiceMessages(issued(id, now));
    expect((await waiting(id, "invoice-reminder")).map((row) => row.sendAfter)).toEqual(
      [-3, 0, 3, 7, 14].map((days) => local(addDays("2027-04-10", days), "09:00")),
    );
    await send(local("2027-04-07", "09:01"));
    expect(emailsTo(email).map((sent) => sent.subject)).toEqual([expect.stringMatching(/^Reminder: invoice INV-/)]);
    expect(emailsTo(email)[0].text).toContain("$50.00");
    await owner.invoice.update({ where: { id }, data: { status: "paid", balance: BigInt(0) } });
    await send(local("2027-04-30", "09:01"));
    expect(emailsTo(email)).toHaveLength(1);
    expect(await waiting(id, "invoice-reminder")).toEqual([]);
  });

  it("sends a reminder at once when a member asks, and refuses while messages are off", async () => {
    const email = uniqueEmail("asked");
    const id = await invoiceOf(await customer("Ari Asked", { email }), new Date(Date.now() + 10 * DAY_MS));
    await setting("messages.send", false);
    const refused = await executeCommand(remindInvoice, await contextOf(alpha.id, founder), { id }, { idempotencyKey: newId() });
    expect(refused.ok ? [] : refused.errors.map((error) => error.reason)).toEqual(["messages_off"]);
    await setting("messages.send", true);
    const answer = await staff(alpha.slug, founder.cookie, "mutation($id: ID!) { invoiceRemind(id: $id) { invoice { id } errors { code reason } } }", { id });
    expect(answer.data?.invoiceRemind).toEqual({ invoice: { id }, errors: [] });
    await send(new Date(Date.now() + MINUTE_MS));
    expect(emailsTo(email)).toHaveLength(1);
  });
});

describe("consents", () => {
  it("are set by a member with evidence and listed newest first", async () => {
    const customerId = await customer("Cleo Consent", { phone: uniquePhone() });
    const SET = "mutation($customerId: ID!, $granted: Boolean!, $evidence: String!) { consentSet(customerId: $customerId, purpose: \"reminder\", channel: SMS, granted: $granted, evidence: $evidence) { consent { purpose channel grantedAt withdrawnAt evidence customer { id } } errors { code field } } }";
    expect((await staff(alpha.slug, founder.cookie, SET, { customerId, granted: true, evidence: " " })).data?.consentSet.errors).toEqual([{ code: "VALIDATION", field: ["evidence"] }]);
    const set = await staff(alpha.slug, founder.cookie, SET, { customerId, granted: true, evidence: "Said yes at the door" });
    expect(set.data?.consentSet.consent).toMatchObject({ purpose: "reminder", channel: "SMS", withdrawnAt: null, evidence: "Said yes at the door", customer: { id: customerId } });
    await staff(alpha.slug, founder.cookie, SET, { customerId, granted: false, evidence: "Asked us to stop" });
    const listed = await staff(alpha.slug, founder.cookie, "query($id: ID!) { consents(customerId: $id) { evidence grantedAt } }", { id: customerId });
    expect(listed.data?.consents.map((row: { evidence: string }) => row.evidence)).toEqual(["Asked us to stop", "Said yes at the door"]);
  });
});
