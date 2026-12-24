import { createUpload } from "@/modules/files/commands";
import { saveCatalogItem } from "@/modules/catalog/commands";
import { saveLocation, setTenantSetting } from "@/modules/company/commands";
import { acceptConversation, linkConversationCustomer, markConversationSpam, resolveConversation, saveWidget, sendMessage } from "@/modules/conversations/commands";
import { receiveVisitorMessage, requestPerson, saveVisitorContact } from "@/modules/conversations/visitor";
import { contactLead, disqualifyLead, loseLead, reopenLead, saveCustomer, saveLead } from "@/modules/crm/commands";
import { discardInvoice, issueInvoice, recordOfflinePayment, returnPayment, saveInvoice, voidInvoice } from "@/modules/finance/commands";
import { uploadKnowledge } from "@/modules/knowledge/commands";
import { cancelOrder, confirmOrder, createOrder, customerCancelOrder, declineOrder } from "@/modules/orders/commands";
import { approveQuote, reviseQuote, saveQuote, submitQuote, withdrawQuote } from "@/modules/quotes/commands";
import { acceptQuoteByLink, declineQuoteByLink, viewQuote } from "@/modules/quotes/portal";
import {
  arriveAppointment,
  confirmAppointment,
  customerAbsentAppointment,
  departAppointment,
  finishAppointment,
  holdAppointment,
  reassignAppointment,
  rescheduleAppointment,
  returnNeededAppointment,
  startAppointment,
} from "@/modules/schedule/commands";
import { completeTask, saveTask } from "@/modules/tasks/commands";
import { saveEmployee } from "@/modules/team/commands";
import { uploadKeyOf } from "@/modules/files/keys";
import { fileStore } from "@/platform/files";
import { newId } from "@/platform/ids";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { MINUTE_MS } from "@/platform/time/units";
import { CUSTOMERS, DEMO_LOGINS, DEMO_PAST_DAYS, DOCUMENTS, LOCATION, PROSPECTS, SECOND_LOCATION, SERVICES, TECHNICIANS, type Service, type Worker } from "./data";
import { assistantSteps } from "./assistant";
import { moreSteps } from "./more";
import { slotsMet, yearSteps } from "./year";
import type { Actor, DemoRun } from "./runner";

// The script of the demo company (PILOT-B11): 8 weeks of work, the 6 weeks before today and the 2 weeks after it. Each
// step is a command of a person at a time in the past. The steps are sorted by their time before they run, so the
// timers of the copy fire in the right order, as they would have in a real company.
//
// Left out until their stories are on main: answers of AI with sources (PILOT-B3); card payments, refunds and disputes
// the Stripe connection and invoices written off (PILOT-B5); orders on hold, shifts, skills and travel (PILOT-B6). Each of those stories adds
// its records here and takes its names off DEMO_LEFT_OUT in index.ts.

/** The document numbers that people read: the series of document_sequence, as their commands name them. */
export type { Series } from "./records";
import type { Series } from "./records";

export interface Step {
  at: Date;
  /** The numbers of each series that the step takes, such as 1 order for orderCreate. */
  takes?: Partial<Record<Series, number>>;
  /** The step takes the number that DEMO_RECORDS names for this series. */
  marks?: Series;
  run: () => Promise<void>;
}

const ANNA: Actor = { member: DEMO_LOGINS.owner.id };
const DINA: Actor = { member: DEMO_LOGINS.specialist.id };
const BEN: Actor = { member: DEMO_LOGINS.operations.id };
const USD = "USD";
const money = (cents: number | bigint) => ({ amount: BigInt(cents), currency: USD });
const LINE_ONE = "1";
/** Every day from 7:00 to 19:00, so the script can plan visits on any day. */
const OPEN_DAY = [{ from: "07:00", to: "19:00" }];
/** How long before the visit an employee leaves for it. */
const TRAVEL_MINUTES = 30;

/** A job of the script: one order, and what happens to it. */
interface Job {
  customer: number;
  services: Service[];
  /** Day of the visit, counted from today, and its start in the time zone of the company. */
  day: number;
  start: string;
  worker: Worker;
  /** Day on which the order is made. */
  made: number;
  path: "paid" | "partial" | "open" | "draft" | "void" | "returned" | "no_show" | "customer_cancelled" | "declined" | "request_cancelled" | "return_needed" | "scheduled" | "prepaid" | "tour";
}

// The 30 orders. Visits of one employee never overlap: each has its own day and start.
const JOBS: Job[] = [
  { customer: 2, services: ["heater"], day: -40, start: "08:00", worker: "luis", made: -42, path: "paid" },
  { customer: 3, services: ["drain"], day: -39, start: "11:00", worker: "dina", made: -41, path: "paid" },
  { customer: 4, services: ["ac"], day: -37, start: "08:00", worker: "sam", made: -40, path: "paid" },
  { customer: 5, services: ["faucet"], day: -35, start: "14:00", worker: "omar", made: -38, path: "paid" },
  { customer: 6, services: ["leak"], day: -33, start: "08:00", worker: "dina", made: -36, path: "paid" },
  { customer: 7, services: ["furnace"], day: -31, start: "11:00", worker: "luis", made: -34, path: "paid" },
  { customer: 8, services: ["drain", "camera"], day: -29, start: "08:00", worker: "sam", made: -32, path: "paid" },
  { customer: 9, services: ["heater"], day: -27, start: "14:00", worker: "omar", made: -30, path: "paid" },
  { customer: 10, services: ["ac"], day: -25, start: "11:00", worker: "dina", made: -28, path: "paid" },
  { customer: 11, services: ["faucet"], day: -23, start: "08:00", worker: "luis", made: -26, path: "paid" },
  { customer: 12, services: ["leak"], day: -21, start: "14:00", worker: "sam", made: -24, path: "paid" },
  { customer: 13, services: ["furnace"], day: -17, start: "11:00", worker: "dina", made: -20, path: "void" },
  { customer: 14, services: ["heater"], day: -15, start: "08:00", worker: "luis", made: -18, path: "returned" },
  { customer: 15, services: ["ac", "leak"], day: -13, start: "14:00", worker: "sam", made: -16, path: "partial" },
  { customer: 16, services: ["faucet"], day: -20, start: "14:00", worker: "omar", made: -23, path: "open" },
  { customer: 17, services: ["drain"], day: -5, start: "11:00", worker: "dina", made: -8, path: "open" },
  { customer: 18, services: ["leak"], day: -2, start: "08:00", worker: "luis", made: -5, path: "draft" },
  { customer: 19, services: ["ac"], day: -9, start: "08:00", worker: "omar", made: -12, path: "no_show" },
  { customer: 20, services: ["heater"], day: 3, start: "08:00", worker: "omar", made: -6, path: "customer_cancelled" },
  { customer: 21, services: ["furnace"], day: -10, start: "11:00", worker: "sam", made: -11, path: "declined" },
  { customer: 22, services: ["drain"], day: -6, start: "11:00", worker: "sam", made: -8, path: "request_cancelled" },
  { customer: 23, services: ["furnace"], day: -1, start: "08:00", worker: "luis", made: -4, path: "return_needed" },
  // SO-512 of the tour: Maria Perez, a visit of Dina today, with INV-1104 paid in part.
  { customer: 0, services: ["drain", "camera"], day: 0, start: "10:00", worker: "dina", made: -3, path: "tour" },
  { customer: 24, services: ["ac"], day: 0, start: "14:00", worker: "dina", made: -4, path: "scheduled" },
  { customer: 25, services: ["leak"], day: 0, start: "08:00", worker: "omar", made: -3, path: "scheduled" },
  { customer: 26, services: ["heater"], day: 1, start: "11:00", worker: "sam", made: -3, path: "prepaid" },
  { customer: 27, services: ["faucet"], day: 4, start: "11:00", worker: "omar", made: -2, path: "prepaid" },
  { customer: 28, services: ["drain"], day: 7, start: "08:00", worker: "dina", made: -2, path: "prepaid" },
];

/** What the steps make, for the steps after them. */
export interface Made {
  locationId: string;
  secondLocationId: string;
  /** The third location, made in ./more.ts; it serves the customers of THIRD_LOCATION.cities. */
  thirdLocationId: string;
  widgetId: string;
  services: Partial<Record<Service, string>>;
  employees: Partial<Record<Worker, string>>;
  customers: { id: string; addressId: string }[];
  leads: Record<string, string>;
  quotes: Record<string, string>;
}

/**
 * The steps of the script for a copy built at `now`. Every step lies before `now`; today means today in the time zone
 * of the company. `recent` steps happen in the last hour, so a held visit and a waiting conversation are fresh.
 */
export function demoSteps(run: DemoRun, timeZone: string, now: Date, options: { withYear: boolean } = { withYear: true }): Step[] {
  const today = dateInZone(now, timeZone);
  const at = (day: number, time: string, plusMinutes = 0) => new Date(zonedToUtcOrThrow(addDays(today, day), time, timeZone).getTime() + plusMinutes * MINUTE_MS);
  const recent = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * MINUTE_MS);
  const dayOf = (day: number) => addDays(today, day);
  const made: Made = { locationId: "", secondLocationId: "", thirdLocationId: "", widgetId: "", services: {}, employees: {}, customers: [], leads: {}, quotes: {} };
  const steps: Step[] = [];
  const step = (time: Date, body: () => Promise<void>, extra: Omit<Step, "at" | "run"> = {}) => steps.push({ at: time, run: body, ...extra });
  const byWorker = (worker: Worker): Actor => (worker === "dina" ? DINA : ANNA);

  // -------------------------------------------------------------------------------------------------------------------
  // The company: location, services, employees, widget, customers.

  step(at(-DEMO_PAST_DAYS, "08:00"), async () => {
    made.locationId = await run.read(async (tx) => (await tx.location.findFirstOrThrow({ select: { id: true } })).id);
    const hours = { weekly: { mon: OPEN_DAY, tue: OPEN_DAY, wed: OPEN_DAY, thu: OPEN_DAY, fri: OPEN_DAY, sat: OPEN_DAY, sun: OPEN_DAY }, exceptions: [] };
    await run.run(ANNA, saveLocation, { id: made.locationId, input: { name: LOCATION.name, address: LOCATION.address, timeZone, businessHours: hours } });
    made.secondLocationId = (await run.run(ANNA, saveLocation, { input: { name: SECOND_LOCATION.name, address: SECOND_LOCATION.address, timeZone, businessHours: hours } })).id;
    for (const [key, service] of Object.entries(SERVICES) as [Service, (typeof SERVICES)[Service]][]) {
      const saved = await run.run(ANNA, saveCatalogItem, { input: { kind: "SERVICE", name: service.name, unit: "visit", durationMinutes: service.minutes, price: money(service.cents) } });
      made.services[key] = (saved as { id: string }).id;
    }
    for (const technician of TECHNICIANS) {
      const saved = await run.run(ANNA, saveEmployee, { input: { fullName: technician.fullName, position: technician.position, hiredOn: dayOf(-400) } });
      made.employees[technician.key] = (saved as { id: string }).id;
    }
    // The demo shows a company at work: the owner closed the start steps, so the start page is the dashboard.
    await run.run(ANNA, setTenantSetting, { key: "onboarding.closed", value: true });
    made.employees.dina = await run.read(
      async (tx) => (await tx.employee.findFirstOrThrow({ where: { membership: { userId: DEMO_LOGINS.specialist.id } }, select: { id: true } })).id,
    );
    made.widgetId = (await run.run(ANNA, saveWidget, { input: { name: "Website", allowedOrigins: ["https://brighthome.example.com"] } })).id;
  });
  CUSTOMERS.forEach((customer, index) => {
    step(at(-DEMO_PAST_DAYS, "09:00", index), async () => {
      const contacts = [
        { kind: "PHONE" as const, value: customer.phone, name: customer.contactName },
        { kind: "EMAIL" as const, value: customer.email, name: customer.contactName },
      ];
      const { id } = await run.run(ANNA, saveCustomer, { input: { kind: customer.kind, displayName: customer.name, contacts, addresses: [{ label: "Home", address: customer.address }] } });
      const address = await run.read((tx) => tx.customerAddress.findFirstOrThrow({ where: { customerId: id }, select: { id: true } }));
      made.customers[index] = { id, addressId: address.id };
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  // Documents for AI: one replaced by a second version, one published, one that failed first.

  const upload = async (title: string, text: string, documentId: string | null, damaged = false): Promise<string> => {
    const content = new TextEncoder().encode(text);
    // A damaged file claims to be a PDF; its first bytes do not match, so the check refuses it.
    const mimeType = damaged ? "application/pdf" : "text/markdown";
    const name = damaged ? `${title}.pdf` : `${title}.md`;
    const file = (await run.run(ANNA, createUpload, { name, mimeType, size: BigInt(content.length) })) as { id: string };
    // The browser puts the bytes at the upload link; the build writes them to the same key.
    await fileStore().write({ key: uploadKeyOf(run.tenantId, file.id), content, contentType: mimeType });
    return (await run.run(ANNA, uploadKnowledge, { documentId, title, audience: "CUSTOMER", fileId: file.id })).id;
  };
  let prices = "";
  let warranty = "";
  step(at(-41, "10:00"), async () => void (prices = await upload(DOCUMENTS.prices.title, DOCUMENTS.prices.v1, null)));
  step(at(-41, "10:10"), async () => void (await upload(DOCUMENTS.area.title, DOCUMENTS.area.v1, null)));
  step(at(-41, "10:20"), async () => void (warranty = await upload(DOCUMENTS.warranty.title, DOCUMENTS.warranty.v1, null, true)));
  step(at(-40, "09:00"), async () => void (await upload(DOCUMENTS.warranty.title, DOCUMENTS.warranty.v1, warranty)));
  step(at(-12, "09:00"), async () => void (await upload(DOCUMENTS.prices.title, DOCUMENTS.prices.v2, prices)));

  // -------------------------------------------------------------------------------------------------------------------
  // Orders, visits, invoices and payments.

  const invoiceOf = (orderId: string) =>
    run.read(async (tx) => (await tx.invoice.findFirstOrThrow({ where: { orderId, status: "draft" }, orderBy: { createdAt: "desc" }, select: { id: true } })).id);
  const invoiceTotal = (invoiceId: string) => run.read(async (tx) => (await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { total: true } })).total);
  const pay = async (customer: number, invoiceId: string, amount: bigint, method: "CASH" | "CHECK" | "BANK", day: number) => {
    const payment = await run.run(ANNA, recordOfflinePayment, {
      input: { customerId: made.customers[customer].id, method, amount: money(amount), allocations: [{ invoiceId, amount: money(amount) }], receivedOn: dayOf(day) },
    });
    return (payment as { id: string }).id;
  };
  const METHODS = ["CASH", "CHECK", "BANK"] as const;

  JOBS.forEach((job, number) => {
    const minutes = job.services.reduce((sum, key) => sum + SERVICES[key].minutes, 0);
    const begin = at(job.day, job.start);
    const end = at(job.day, job.start, minutes);
    const created = at(job.made, "09:30", number * 2);
    const state = { order: "", visit: "", invoice: "" };
    const customer = () => made.customers[job.customer];
    const lines = () => job.services.map((key) => ({ catalogItemId: made.services[key]!, quantity: LINE_ONE, fulfilment: "APPOINTMENT" as const }));
    const hold = async (startsAt: Date, endsAt: Date, worker: Worker, followUpOfId: string | null = null) =>
      (
        await run.run(ANNA, holdAppointment, {
          input: { orderId: state.order, kind: "ON_SITE", startsAt, endsAt, addressId: customer().addressId, locationId: made.locationId, employeeIds: [made.employees[worker]!], followUpOfId },
        })
      ).id;

    step(
      created,
      async () => {
        state.order = (await run.run(ANNA, createOrder, { input: { customerId: customer().id, addressId: customer().addressId, locationId: made.locationId, lines: lines() } })).id;
      },
      { takes: { sales_order: 1 }, ...(job.path === "tour" ? { marks: "sales_order" as const } : {}) },
    );
    if (job.path === "declined") {
      step(new Date(created.getTime() + 3 * 60 * MINUTE_MS), async () => void (await run.run(ANNA, declineOrder, { id: state.order, reason: "We do not repair this model of furnace." })));
      return;
    }
    // The customer calls off the request before it is confirmed.
    if (job.path === "request_cancelled") {
      step(at(job.made + 1, "10:00"), async () => void (await run.run(ANNA, customerCancelOrder, { id: state.order, reason: "Fixed it alone." })));
      return;
    }
    step(new Date(created.getTime() + MINUTE_MS), async () => {
      state.visit = await hold(begin, end, job.worker);
      await run.run(ANNA, confirmOrder, { id: state.order });
    });

    if (job.path === "customer_cancelled") {
      step(at(-1, "16:00"), async () => void (await run.run(ANNA, customerCancelOrder, { id: state.order, reason: "Bought a new heater instead." })));
      return;
    }
    if (job.path === "no_show") {
      step(at(job.day, job.start, 20), async () => void (await run.run(ANNA, customerAbsentAppointment, { id: state.visit, occurredAt: run.time, reason: "Nobody opened the door." })));
      step(at(job.day, "17:00"), async () => void (await run.run(ANNA, cancelOrder, { id: state.order, reason: "The customer did not answer our calls." })));
      return;
    }
    if (job.path === "tour") {
      // Billed from its confirmation (#235): the customer paid a part in advance.
      step(
        at(job.made, "11:00"),
        async () => {
          state.invoice = (
            await run.run(ANNA, saveInvoice, { input: { customerId: customer().id, orderId: state.order, kind: "FINAL", lines: await orderLines(state.order) } })
          ).id;
          await run.run(ANNA, issueInvoice, { id: state.invoice });
        },
        { takes: { invoice: 1 }, marks: "invoice" },
      );
      step(at(job.made + 1, "12:00"), async () => void (await pay(job.customer, state.invoice, BigInt(10_000), "CHECK", job.made + 1)));
      return;
    }
    if (job.path === "scheduled") return;
    if (job.path === "prepaid") {
      step(
        at(job.made, "11:30", number),
        async () => {
          state.invoice = (
            await run.run(ANNA, saveInvoice, { input: { customerId: customer().id, orderId: state.order, kind: "FINAL", lines: await orderLines(state.order) } })
          ).id;
          await run.run(ANNA, issueInvoice, { id: state.invoice });
        },
        { takes: { invoice: 1 } },
      );
      step(at(job.made, "15:00", number), async () => void (await pay(job.customer, state.invoice, await invoiceTotal(state.invoice), "BANK", job.made)));
      if (job.day === 1) {
        // The customer asked for the morning: the visit moved, with the same employee.
        step(at(-1, "10:00"), async () => void (await run.run(ANNA, rescheduleAppointment, { id: state.visit, startsAt: at(job.day, "08:00"), endsAt: at(job.day, "08:00", minutes) })));
      }
      if (job.day === 4) {
        step(at(-1, "10:30"), async () => void (await run.run(ANNA, reassignAppointment, { id: state.visit, employeeIds: [made.employees.luis!] })));
      }
      return;
    }

    // The visit happens: on the way, there, started.
    const worker = byWorker(job.worker);
    step(at(job.day, job.start, -TRAVEL_MINUTES), async () => void (await run.run(worker, departAppointment, { id: state.visit, occurredAt: run.time })));
    step(begin, async () => void (await run.run(worker, arriveAppointment, { id: state.visit, occurredAt: run.time })));
    step(at(job.day, job.start, 5), async () => void (await run.run(worker, startAppointment, { id: state.visit, occurredAt: run.time })));
    if (job.path === "return_needed") {
      step(at(job.day, job.start, 90), async () => {
        await run.run(worker, returnNeededAppointment, { id: state.visit, occurredAt: run.time, reason: "The part must be ordered." });
        // The follow-up visit, when the part has come.
        const startsAt = at(2, "08:00");
        await hold(startsAt, at(2, "08:00", minutes), job.worker, state.visit);
      });
      step(at(job.day, job.start, 92), async () => {
        const visit = await run.read(async (tx) => (await tx.appointment.findFirstOrThrow({ where: { orderId: state.order, status: "held" }, select: { id: true } })).id);
        await run.run(ANNA, confirmAppointment, { id: visit });
      });
      return;
    }
    step(end, async () => {
      await run.run(worker, finishAppointment, { id: state.visit, occurredAt: run.time, note: "Done. The customer is happy." });
      state.invoice = await invoiceOf(state.order);
    });
    if (job.path === "draft") return;
    const issued = at(job.day, job.start, minutes + 30);
    step(issued, async () => void (await run.run(ANNA, issueInvoice, { id: state.invoice })), { takes: { invoice: 1 } });

    const paidDay = Math.min(job.day + 3, -1);
    if (job.path === "paid") {
      step(at(paidDay, "12:00", number), async () => void (await pay(job.customer, state.invoice, await invoiceTotal(state.invoice), METHODS[number % METHODS.length], paidDay)));
    }
    if (job.path === "partial") {
      step(at(paidDay, "12:00", number), async () => void (await pay(job.customer, state.invoice, (await invoiceTotal(state.invoice)) / BigInt(2), "CASH", paidDay)));
    }
    if (job.path === "returned") {
      let payment = "";
      step(at(job.day + 1, "12:00"), async () => void (payment = await pay(job.customer, state.invoice, await invoiceTotal(state.invoice), "CHECK", job.day + 1)));
      step(at(job.day + 3, "10:00"), async () => void (await run.run(ANNA, returnPayment, { id: payment, reason: "The bank returned the check." })));
    }
    if (job.path === "void") {
      step(
        at(job.day + 1, "09:00"),
        async () => {
          await run.run(ANNA, voidInvoice, { id: state.invoice, reason: "Wrong service on the invoice." });
          const fresh = await run.run(ANNA, saveInvoice, { input: { customerId: customer().id, orderId: state.order, kind: "FINAL", lines: await orderLines(state.order) } });
          state.invoice = fresh.id;
          await run.run(ANNA, issueInvoice, { id: state.invoice });
        },
        { takes: { invoice: 1 } },
      );
      step(at(job.day + 4, "12:00"), async () => void (await pay(job.customer, state.invoice, await invoiceTotal(state.invoice), "BANK", job.day + 4)));
    }
  });

  /** The lines of an order, as an invoice by hand bills them. */
  async function orderLines(orderId: string) {
    const rows = await run.read((tx) => tx.orderLine.findMany({ where: { orderId, removedAt: null }, orderBy: { position: "asc" }, select: { id: true } }));
    return rows.map((line) => ({ orderLineId: line.id, quantity: LINE_ONE }));
  }

  // Invoices for a customer alone: the yearly service plan.
  const plans: { customer: number; path: "paid" | "open" | "discarded" }[] = [
    { customer: 29, path: "paid" },
    { customer: 30, path: "open" },
    { customer: 31, path: "discarded" },
  ];
  plans.forEach((plan, number) => {
    let invoice = "";
    const save = async () =>
      (invoice = (
        await run.run(ANNA, saveInvoice, {
          input: { customerId: made.customers[plan.customer].id, kind: "STANDALONE", lines: [{ catalogItemId: made.services.plan!, quantity: LINE_ONE }] },
        })
      ).id);
    if (plan.path === "discarded") {
      step(at(-11, "15:00"), async () => {
        await save();
        await run.run(ANNA, discardInvoice, { id: invoice });
      });
      return;
    }
    step(
      at(-14 + number, "15:00"),
      async () => {
        await save();
        await run.run(ANNA, issueInvoice, { id: invoice });
      },
      { takes: { invoice: 1 } },
    );
    if (plan.path === "paid") step(at(-7, "15:00"), async () => void (await pay(plan.customer, invoice, await invoiceTotal(invoice), "CASH", -7)));
  });

  // -------------------------------------------------------------------------------------------------------------------
  // Leads and quotes.

  const sources = () => run.read((tx) => tx.leadSource.findMany({ select: { id: true, name: true } }));
  const sourceId = async (name: string) => (await sources()).find((source) => source.name === name)!.id;
  const lead = (key: string, day: number, input: { customer?: number; prospect?: number; need: string; source: string }) =>
    step(at(day, "09:00", Object.keys(made.leads).length + 1), async () => {
      const prospect = input.prospect !== undefined ? PROSPECTS[input.prospect] : null;
      const known = input.customer !== undefined ? CUSTOMERS[input.customer] : null;
      made.leads[key] = (
        await run.run(ANNA, saveLead, {
          input: {
            sourceId: await sourceId(input.source),
            customerId: known ? made.customers[input.customer!].id : null,
            contactName: known?.contactName ?? known?.name ?? prospect?.name ?? null,
            contactPhone: known?.phone ?? prospect?.phone ?? null,
            contactEmail: known?.email ?? prospect?.email ?? null,
            need: input.need,
          },
        })
      ).id;
    });
  const quote = (key: string, time: Date, author: Actor, input: { lead: string; customer: number; lines: { service: Service; quantity?: string; discountCents?: number }[]; validDays?: number }, marks = false) =>
    step(
      time,
      async () => {
        const customer = made.customers[input.customer];
        const lines = input.lines.map((line) => ({
          catalogItemId: made.services[line.service]!,
          quantity: line.quantity ?? LINE_ONE,
          ...(line.discountCents ? { discount: money(line.discountCents) } : {}),
        }));
        const validUntil = input.validDays !== undefined ? addDays(dateInZone(run.time, timeZone), input.validDays) : null;
        made.quotes[key] = (
          await run.run(author, saveQuote, { input: { leadId: made.leads[input.lead], customerId: customer.id, locationId: made.locationId, addressId: customer.addressId, lines, validUntil } })
        ).id;
        await run.run(author, submitQuote, { id: made.quotes[key] });
      },
      { takes: { quote: 1 }, ...(marks ? { marks: "quote" as const } : {}) },
    );

  // Q-208 of the tour: Ben gives the cafe 15% on the labor, above his limit of 10%, so it waits for Anna.
  lead("hill", -6, { customer: 1, need: "A grease trap for the kitchen of the cafe.", source: "Phone" });
  quote("hill", at(-5, "14:00"), BEN, { lead: "hill", customer: 1, lines: [{ service: "grease" }, { service: "labor", quantity: "4", discountCents: 7_500 }] }, true);

  lead("accepted", -9, { customer: 32, need: "Replace the old water heater.", source: "Website" });
  quote("accepted", at(-8, "11:00"), ANNA, { lead: "accepted", customer: 32, lines: [{ service: "heater" }, { service: "labor", quantity: "2" }] });
  step(at(-7, "18:00"), async () => void (await run.run("customer", viewQuote, { id: made.quotes.accepted })));
  step(at(-7, "18:05"), async () => void (await run.run("customer", acceptQuoteByLink, { id: made.quotes.accepted, signedName: CUSTOMERS[32].name, ip: null })), {
    takes: { sales_order: 1 },
  });
  step(at(-6, "09:00"), async () => {
    const order = await run.read(async (tx) => (await tx.salesOrder.findFirstOrThrow({ where: { quoteId: made.quotes.accepted }, select: { id: true } })).id);
    const startsAt = at(5, "11:00");
    await run.run(ANNA, holdAppointment, {
      input: { orderId: order, kind: "ON_SITE", startsAt, endsAt: at(5, "13:00"), addressId: made.customers[32].addressId, locationId: made.locationId, employeeIds: [made.employees.omar!] },
    });
    await run.run(ANNA, confirmOrder, { id: order });
  });

  lead("declined", -20, { customer: 33, need: "New faucets in two bathrooms.", source: "Referral" });
  quote("declined", at(-19, "11:00"), ANNA, { lead: "declined", customer: 33, lines: [{ service: "faucet", quantity: "2" }] });
  step(at(-17, "20:00"), async () => void (await run.run("customer", declineQuoteByLink, { id: made.quotes.declined, reason: "Too expensive for us now." })));

  lead("expired", -25, { customer: 34, need: "Furnace makes a noise.", source: "Phone" });
  quote("expired", at(-24, "11:00"), ANNA, { lead: "expired", customer: 34, lines: [{ service: "furnace" }], validDays: 7 });

  lead("sent", -4, { customer: 35, need: "AC does not cool the bedroom.", source: "Email" });
  quote("sent", at(-3, "16:00"), ANNA, { lead: "sent", customer: 35, lines: [{ service: "ac" }, { service: "leak" }] });
  step(at(-2, "19:00"), async () => void (await run.run("customer", viewQuote, { id: made.quotes.sent })));

  lead("revised", -10, { customer: 36, need: "Clean all drains of the house.", source: "Website" });
  quote("revised", at(-9, "11:00"), ANNA, { lead: "revised", customer: 36, lines: [{ service: "drain", quantity: "3" }] });
  step(at(-2, "10:00"), async () => void (await run.run(ANNA, reviseQuote, { id: made.quotes.revised })));

  lead("withdrawn", -16, { customer: 37, need: "Check the water heater.", source: "Phone" });
  step(
    at(-15, "11:00"),
    async () => {
      const customer = made.customers[37];
      made.quotes.withdrawn = (
        await run.run(ANNA, saveQuote, { input: { leadId: made.leads.withdrawn, customerId: customer.id, locationId: made.locationId, lines: [{ catalogItemId: made.services.heater!, quantity: LINE_ONE }] } })
      ).id;
    },
    { takes: { quote: 1 } },
  );
  step(at(-14, "11:00"), async () => void (await run.run(ANNA, withdrawQuote, { id: made.quotes.withdrawn, reason: "The customer repaired it alone." })));

  // Ben gives 12% on a big job; Anna approves it the next day.
  lead("approved", -8, { customer: 38, need: "A new grease trap for the restaurant.", source: "Referral" });
  quote("approved", at(-7, "10:00"), BEN, { lead: "approved", customer: 38, lines: [{ service: "grease" }, { service: "labor", quantity: "2", discountCents: 3_000 }] });
  step(at(-6, "10:00"), async () => void (await run.run(ANNA, approveQuote, { id: made.quotes.approved })));

  // Leads without a quote, in each other status.
  lead("new", -1, { prospect: 0, need: "Leak under the kitchen sink.", source: "Phone" });
  lead("contacted", -3, { prospect: 1, need: "Yearly check of the furnace.", source: "Email" });
  step(at(-2, "11:00"), async () => void (await run.run(ANNA, contactLead, { id: made.leads.contacted })));
  lead("lost", -18, { prospect: 2, need: "Install a new boiler.", source: "Website" });
  step(at(-16, "11:00"), async () => void (await run.run(ANNA, loseLead, { id: made.leads.lost, reason: "Chose another company." })));
  lead("reopened", -22, { prospect: 3, need: "Install a water softener.", source: "Referral" });
  step(at(-20, "11:00"), async () => void (await run.run(ANNA, loseLead, { id: made.leads.reopened, reason: "No answer." })));
  step(at(-4, "11:00"), async () => void (await run.run(ANNA, reopenLead, { id: made.leads.reopened })));
  lead("spam", -12, { prospect: 4, need: "Buy cheap watches.", source: "Other" });
  step(at(-12, "12:00"), async () => void (await run.run(ANNA, disqualifyLead, { id: made.leads.spam, reason: "spam" })));

  // -------------------------------------------------------------------------------------------------------------------
  // Conversations of the chat. AI does not answer before PILOT-B3, so every conversation goes to a person.

  const visitor = (number: number) => ({ channelId: made.widgetId, visitorHash: `demo-visitor-${number}` });
  const message = async (number: number, body: string) =>
    (await run.run("visitor", receiveVisitorMessage, { ...visitor(number), clientId: newId(), body })).conversationId;
  const talk = async (number: number, question: string, answer: string, by: Actor = ANNA) => {
    const conversation = await message(number, question);
    await run.run(by, acceptConversation, { id: conversation });
    await run.run(by, sendMessage, { conversationId: conversation, body: answer });
    return conversation;
  };

  // Resolved 30 days ago: its 72 hours to continue ended, so it is closed.
  step(at(-30, "13:00"), async () => {
    const conversation = await talk(1, "Do you work on Sundays?", "Yes, every day from 7:00 to 19:00.");
    await run.run(ANNA, resolveConversation, { id: conversation });
  });
  step(at(-26, "03:00"), async () => {
    const conversation = await message(2, "Cheap watches here, visit our shop!");
    await run.run(ANNA, markConversationSpam, { id: conversation });
  });
  // A visitor who left a phone: the conversation makes a lead.
  step(at(-3, "17:00"), async () => {
    await run.run("visitor", saveVisitorContact, { ...visitor(3), name: PROSPECTS[5].name, phone: PROSPECTS[5].phone });
    const conversation = await talk(3, "Can you install a new dishwasher line?", "Yes. We will call you tomorrow to plan it.");
    await run.run(ANNA, resolveConversation, { id: conversation });
  });
  step(at(-2, "12:00"), async () => {
    const conversation = await talk(4, "How much is a drain cleaning?", "A drain cleaning costs $140.");
    await run.run(ANNA, resolveConversation, { id: conversation });
  });
  step(at(-1, "15:00"), async () => {
    await run.run("visitor", saveVisitorContact, { ...visitor(5), name: PROSPECTS[6].name, email: PROSPECTS[6].email });
    await run.run("visitor", requestPerson, visitor(5));
    const conversation = await talk(5, "I want to talk to a person about a new heater.", "Hi Kevin, Anna here. What size is your house?");
    await run.run(ANNA, resolveConversation, { id: conversation });
  });
  step(at(-1, "16:00"), async () => {
    const conversation = await talk(6, "Is the visit of Dina still at 14:00 tomorrow?", "Yes, Dina comes at 14:00.", BEN);
    await run.run(BEN, resolveConversation, { id: conversation });
  });
  // The conversation of the tour: Maria Perez asks about her visit, and Anna answers.
  step(at(-1, "18:00"), async () => {
    const conversation = await talk(7, "Can Dina also check the kitchen sink tomorrow?", "Hi Maria, Anna here. Yes, Dina will check it too.");
    await run.run(ANNA, linkConversationCustomer, { id: conversation, customerId: made.customers[0].id });
  });
  // A visitor waits for a person now.
  step(recent(20), async () => void (await message(8, "Hello, my water heater leaks. Can someone come today?")));

  // -------------------------------------------------------------------------------------------------------------------
  // Tasks.

  step(at(-2, "08:30"), async () => {
    await run.run(ANNA, saveTask, { input: { title: "Bring the camera for the drain of Maria Perez", assigneeId: await memberOf(DEMO_LOGINS.specialist.id), dueAt: at(0, "09:00") } });
    await run.run(ANNA, saveTask, { input: { title: "Call Hill Cafe about the grease trap", assigneeId: await memberOf(DEMO_LOGINS.operations.id), dueAt: at(1, "12:00") } });
    const done = await run.run(ANNA, saveTask, { input: { title: "Order filters for the AC tune-ups", assigneeId: await memberOf(DEMO_LOGINS.operations.id), dueAt: at(-1, "12:00") } });
    await run.run(BEN, completeTask, { id: done.id });
  });
  async function memberOf(userId: string) {
    return run.read(async (tx) => (await tx.membership.findFirstOrThrow({ where: { userId }, select: { id: true } })).id);
  }

  // -------------------------------------------------------------------------------------------------------------------
  // An order that waits for its confirmation, with its held visit.

  step(
    recent(12),
    async () => {
      const customer = made.customers[39];
      const order = (await run.run(ANNA, createOrder, { input: { customerId: customer.id, addressId: customer.addressId, locationId: made.locationId, lines: [{ catalogItemId: made.services.leak!, quantity: LINE_ONE, fulfilment: "APPOINTMENT" }] } })).id;
      await run.run(ANNA, holdAppointment, {
        input: { orderId: order, kind: "ON_SITE", startsAt: at(2, "14:00"), endsAt: at(2, "15:00"), addressId: customer.addressId, locationId: made.locationId, employeeIds: [made.employees.dina!] },
      });
    },
    { takes: { sales_order: 1 } },
  );

  // -------------------------------------------------------------------------------------------------------------------
  // The year before: hundreds of orders, quotes, leads, conversations, tasks and time off (./year.ts), and the rest of
  // the company at work now (./more.ts).

  if (options.withYear) {
    const kit = { run, timeZone, now, at, recent, dayOf, made, money, invoiceOf, invoiceTotal, sourceId, busy: busyFromJobs() };
    steps.push(...yearSteps(kit), ...moreSteps(kit, timeZone), ...assistantSteps(kit));
  }
  return steps;
}

/**
 * The slots of the year that the visits above take, as `worker|day|start`, so the visits of the year never meet them.
 * Rescheduled and follow-up visits take both their times.
 */
function busyFromJobs(): Set<string> {
  const busy = new Set<string>();
  const take = (worker: Worker, day: number, start: string, minutes: number) => slotsMet(start, minutes).forEach((slot) => busy.add(`${worker}|${day}|${slot}`));
  for (const job of JOBS) take(job.worker, job.day, job.start, job.services.reduce((sum, key) => sum + SERVICES[key].minutes, 0));
  // The follow-up of Luis, the visit of Omar on day 5, the plan visit of Dina, the moved visit of Sam, and the visit given to Luis.
  const more: [Worker, number, string, number][] = [["luis", 2, "08:00", 120], ["omar", 5, "11:00", 120], ["dina", 2, "14:00", 60], ["sam", 1, "08:00", 120], ["luis", 4, "11:00", 60]];
  for (const [worker, day, start, minutes] of more) take(worker, day, start, minutes);
  return busy;
}
