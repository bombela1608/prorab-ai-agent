import { createUpload } from "@/modules/files/commands";
import { uploadKeyOf } from "@/modules/files/keys";
import { saveCatalogItem } from "@/modules/catalog/commands";
import { saveLocation } from "@/modules/company/commands";
import { acceptConversation, linkConversationCustomer, resolveConversation, sendMessage } from "@/modules/conversations/commands";
import { receiveVisitorMessage, saveVisitorContact } from "@/modules/conversations/visitor";
import { contactLead, qualifyLead, saveLead } from "@/modules/crm/commands";
import { uploadKnowledge } from "@/modules/knowledge/commands";
import { saveQuote, submitQuote } from "@/modules/quotes/commands";
import { viewQuote } from "@/modules/quotes/portal";
import { completeTask, saveTask } from "@/modules/tasks/commands";
import { fileStore } from "@/platform/files";
import { newId } from "@/platform/ids";
import { addDays } from "@/platform/time/zones";
import { CUSTOMERS, DEMO_LOGINS, DEMO_PAST_DAYS, MORE_DOCUMENTS, MORE_SERVICES, prospectOfYear, THIRD_LOCATION } from "./data";
import type { Actor } from "./runner";
import type { Step } from "./script";
import type { YearKit } from "./year";

// More of the demo company (PILOT-B11), so that each page of the demo looks like a company at work: a third location,
// a full catalog, chats with a history and some open now, tasks of each member, more documents for AI, and leads and
// quotes of the last days in each stage. The calendar of these weeks is filled in ./year.ts. Nothing here touches the
// records of the tour, and every number it takes comes after theirs.

const ANNA: Actor = { member: DEMO_LOGINS.owner.id };
const BEN: Actor = { member: DEMO_LOGINS.operations.id };
const RACHEL: Actor = { member: DEMO_LOGINS.admin.id };
const LINE_ONE = "1";
/** Quotes of the last days are valid this long, so none of them expires before the next build. */
const QUOTE_VALID_DAYS = 21;
/**
 * The first day of the quotes and orders here: after Q-208 of the tour (5 days ago), so the tour keeps its number. A
 * test of the build fails if a step takes a number before the one of the tour.
 */
const AFTER_TOUR_DAY = -4;

/**
 * Shorter hours than the other locations: from 8:00 to 18:00 on weekdays and to 17:00 at the weekend. Every visit of
 * the year fits in them, the last one of a day from 14:00 for at most 150 minutes (./year.ts).
 */
const SHORT_WEEK = {
  weekly: {
    mon: [{ from: "08:00", to: "18:00" }],
    tue: [{ from: "08:00", to: "18:00" }],
    wed: [{ from: "08:00", to: "18:00" }],
    thu: [{ from: "08:00", to: "18:00" }],
    fri: [{ from: "08:00", to: "18:00" }],
    sat: [{ from: "08:00", to: "17:00" }],
    sun: [{ from: "08:00", to: "17:00" }],
  },
  exceptions: [],
};

/**
 * Chats with a history: what the visitor asks and what the office answers, in turns. `customer` links the chat to a
 * customer of the script; `open` keeps it with a person now, `waits` leaves the last question without an answer.
 */
const CHATS: { day: number; customer?: number; by: Actor; turns: string[]; open?: boolean; waits?: boolean }[] = [
  {
    day: -21,
    customer: 3,
    by: ANNA,
    turns: [
      "Hi, the AC makes a loud rattle since yesterday.",
      "Sorry to hear that. Is it the unit outside or the one in the attic?",
      "The one outside, next to the garage.",
      "Most often it is a loose fan blade. Luis can come Thursday at 11:00. Does that work?",
      "Thursday works. Thank you!",
    ],
  },
  {
    day: -17,
    customer: 9,
    by: BEN,
    turns: [
      "Can I get a copy of my last invoice?",
      "Of course. Which email should I send it to?",
      "The one you have is fine.",
      "Done, it is on its way. Anything else?",
      "No, that is all. Thanks.",
    ],
  },
  {
    day: -14,
    by: RACHEL,
    turns: [
      "Do you install water softeners?",
      "We service them, and we install the ones we sell. What city are you in?",
      "Burbank.",
      "We work in Burbank every day. A service costs $129. Shall I book you?",
      "Let me ask my wife first and come back.",
    ],
  },
  {
    day: -11,
    customer: 12,
    by: ANNA,
    turns: [
      "Our kitchen sink drains very slowly again.",
      "Hi Mason. It was cleaned in the spring; it may need a camera check this time.",
      "OK, what does that cost?",
      "Drain cleaning is $140 and the camera check $80. Sam has time on Monday morning.",
      "Monday morning is good.",
      "Booked for Monday at 8:00. Sam calls 30 minutes before.",
    ],
  },
  {
    day: -8,
    customer: 21,
    by: BEN,
    turns: [
      "Is it normal that the new water heater clicks at night?",
      "A soft click when it heats up is normal. A loud bang is not. Which one is it?",
      "A soft click.",
      "Then all is fine. Call us if it gets louder: the repair is under warranty for a year.",
    ],
  },
  {
    day: -6,
    by: RACHEL,
    turns: [
      "Do you have a plan for regular maintenance?",
      "Yes: the yearly service plan is $190. We check heating in the fall and AC in the spring.",
      "Does it include a discount on repairs?",
      "Yes, 10% off every repair while the plan runs.",
      "Sounds good, please sign me up.",
      "Great. I will send you the plan to sign today.",
    ],
  },
  {
    day: -4,
    customer: 27,
    by: ANNA,
    turns: [
      "Can you move my visit to the afternoon?",
      "Yes. Omar has 14:00 free on the same day. Shall I move it?",
      "Yes please.",
      "Moved to 14:00. You get a reminder the day before.",
    ],
  },
  {
    day: -3,
    customer: 33,
    by: BEN,
    turns: [
      "We smell gas near the water heater.",
      "Please leave the house and call the gas company at once. We send someone within 2 hours.",
      "The gas company came and closed the valve.",
      "Good. Our technician will check the heater and the line today at 14:00.",
    ],
  },
  // With a person now: answered, and waiting for the visitor or the office.
  {
    day: 0,
    customer: 15,
    by: ANNA,
    open: true,
    turns: ["Hi, can I pay the rest of my invoice by bank transfer?", "Yes, of course. The bank details are on the invoice.", "I cannot find them. Can you send them again?"],
  },
  {
    day: 0,
    by: BEN,
    open: true,
    turns: ["How long does a furnace repair take?", "Usually two hours. Do you know what is wrong with it?", "It turns on and off every few minutes."],
  },
  {
    day: 0,
    customer: 30,
    by: RACHEL,
    open: true,
    turns: ["We need a plumber for the dental office before Friday.", "Hi Peter. What does the plumber need to fix?", "The staff toilet runs all the time, and a sink leaks."],
  },
  // Waiting for a person now.
  { day: 0, by: ANNA, waits: true, turns: ["Hello, is anyone there? Our basement has water on the floor."] },
  { day: 0, by: ANNA, waits: true, turns: ["Do you clean dryer vents?"] },
];

/** Tasks of the members, due in the last and next days: some for each member, one late, some done. */
const TASKS: { title: string; who: keyof typeof DEMO_LOGINS; due: number; dueAt: string; customer?: number; done?: boolean }[] = [
  { title: "Take the spare thermostat to the van", who: "specialist", due: 0, dueAt: "08:00" },
  { title: "Send photos of the leak to the office", who: "specialist", due: 0, dueAt: "17:00", customer: 17 },
  { title: "Check the pressure valve again", who: "specialist", due: 1, dueAt: "12:00", customer: 22 },
  { title: "Fill in the time sheet of last week", who: "specialist", due: -1, dueAt: "18:00" },
  { title: "Renew the plumbing license", who: "specialist", due: 6, dueAt: "12:00" },
  { title: "Pick up the new drain camera", who: "specialist", due: -2, dueAt: "10:00", done: true },
  { title: "Call back about the second visit", who: "operations", due: 0, dueAt: "11:00", customer: 25 },
  { title: "Order filters for next week", who: "operations", due: 1, dueAt: "09:00" },
  { title: "Confirm the visits of Saturday", who: "operations", due: 2, dueAt: "15:00" },
  { title: "Send the overdue reminders", who: "finance", due: 0, dueAt: "10:00" },
  { title: "Close the books of last month", who: "finance", due: 3, dueAt: "17:00" },
  { title: "Plan the vacation of the team for summer", who: "hr", due: 5, dueAt: "12:00" },
  { title: "Onboard the new apprentice", who: "hr", due: 1, dueAt: "09:30" },
  { title: "Update the price list on the website", who: "admin", due: 2, dueAt: "16:00" },
  { title: "Review the quote for the dental office", who: "owner", due: 1, dueAt: "10:00", customer: 30 },
  { title: "Meet the new supplier of water heaters", who: "owner", due: 4, dueAt: "14:00" },
];

/** Leads of the last days of people who are not customers yet: new, called, and qualified. */
const LEADS: { number: number; day: number; stage: "new" | "contacted" | "qualified"; need: string; source: string }[] = [
  { number: 70, day: -1, stage: "new", need: "A new water heater for a house of four.", source: "Website" },
  { number: 71, day: -1, stage: "new", need: "The garbage disposal is stuck.", source: "Phone" },
  { number: 72, day: 0, stage: "new", need: "Install a thermostat that works with the phone.", source: "Email" },
  { number: 73, day: 0, stage: "new", need: "Duct cleaning before the baby comes.", source: "Referral" },
  { number: 74, day: -3, stage: "contacted", need: "Toilet runs all night.", source: "Phone" },
  { number: 75, day: -2, stage: "contacted", need: "Low water pressure in the shower.", source: "Website" },
  { number: 76, day: -3, stage: "qualified", need: "Replace all faucets of a rental.", source: "Referral" },
  { number: 77, day: -2, stage: "qualified", need: "A sewer line inspection before buying a house.", source: "Phone" },
];

/**
 * Quotes of the last days for customers of the script: drafts that are not sent yet, sent ones, and ones the customer
 * opened. Each has its lead. `discount` is in cents on the first line.
 */
const QUOTES: { customer: number; day: number; state: "draft" | "sent" | "viewed"; services: string[]; discount?: number }[] = [
  { customer: 31, day: -1, state: "draft", services: ["Water heater repair", "Labor, extra hour"] },
  { customer: 32, day: 0, state: "draft", services: ["Furnace repair"] },
  { customer: 34, day: -3, state: "sent", services: ["AC tune-up", "Leak check"] },
  { customer: 35, day: -2, state: "sent", services: ["Faucet replacement", "Faucet replacement"] },
  { customer: 36, day: -3, state: "viewed", services: ["Drain cleaning", "Camera check"], discount: 1_000 },
  { customer: 37, day: -2, state: "viewed", services: ["Yearly service plan"] },
];

export function moreSteps(kit: YearKit, timeZone: string): Step[] {
  const { run, at, made } = kit;
  const steps: Step[] = [];
  const step = (time: Date, body: () => Promise<void>, extra: Omit<Step, "at" | "run"> = {}) => steps.push({ at: time, run: body, ...extra });
  /** A time of `day`, but never after the build: the steps of today happen in the last hours. */
  const until = (day: number, time: string, plusMinutes = 0) => {
    const wanted = at(day, time, plusMinutes);
    return wanted > kit.now ? kit.recent(240 - plusMinutes) : wanted;
  };
  const memberOf = (key: keyof typeof DEMO_LOGINS) =>
    run.read(async (tx) => (await tx.membership.findFirstOrThrow({ where: { userId: DEMO_LOGINS[key].id }, select: { id: true } })).id);
  const serviceId = (name: string) => run.read(async (tx) => (await tx.catalogItem.findFirstOrThrow({ where: { name }, select: { id: true } })).id);

  // -------------------------------------------------------------------------------------------------------------------
  // The third location and the rest of the catalog, at the start of the year.

  step(at(-DEMO_PAST_DAYS, "08:05"), async () => {
    made.thirdLocationId = (await run.run(ANNA, saveLocation, { input: { name: THIRD_LOCATION.name, address: THIRD_LOCATION.address, timeZone, businessHours: SHORT_WEEK } })).id;
    for (const service of MORE_SERVICES) {
      await run.run(ANNA, saveCatalogItem, { input: { kind: "SERVICE", name: service.name, unit: "visit", durationMinutes: service.minutes, price: kit.money(service.cents) } });
    }
  });

  // -------------------------------------------------------------------------------------------------------------------
  // Documents for AI, published over the last weeks.

  MORE_DOCUMENTS.forEach((document, number) => {
    step(at(-35 + number * 6, "10:30"), async () => {
      const content = new TextEncoder().encode(document.text);
      const file = (await run.run(ANNA, createUpload, { name: `${document.title}.md`, mimeType: "text/markdown", size: BigInt(content.length) })) as { id: string };
      // The browser puts the bytes at the upload link; the build writes them to the same key.
      await fileStore().write({ key: uploadKeyOf(run.tenantId, file.id), content, contentType: "text/markdown" });
      await run.run(ANNA, uploadKnowledge, { documentId: null, title: document.title, audience: "CUSTOMER", fileId: file.id });
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  // Chats with a history.

  CHATS.forEach((chat, number) => {
    const channel = () => ({ channelId: made.widgetId, visitorHash: `demo-more-visitor-${number}` });
    const ask = (body: string) => run.run("visitor", receiveVisitorMessage, { ...channel(), clientId: newId(), body });
    const begin = chat.day === 0 ? kit.recent(180 - number * 7) : at(chat.day, "10:00", number * 13);
    step(begin, async () => {
      const known = chat.customer !== undefined ? CUSTOMERS[chat.customer] : null;
      if (known) await run.run("visitor", saveVisitorContact, { ...channel(), name: known.contactName ?? known.name, phone: known.phone });
      const { conversationId } = await ask(chat.turns[0]);
      if (chat.waits) return;
      await run.run(chat.by, acceptConversation, { id: conversationId });
      if (known) await run.run(chat.by, linkConversationCustomer, { id: conversationId, customerId: made.customers[known.index].id });
      // The turns follow each other; the office answers the even ones.
      for (const [turn, body] of chat.turns.slice(1).entries()) {
        if (turn % 2 === 0) await run.run(chat.by, sendMessage, { conversationId, body });
        else await ask(body);
      }
      if (!chat.open) await run.run(chat.by, resolveConversation, { id: conversationId });
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  // Tasks of each member, given by Anna two days ago; hers she gives herself.

  TASKS.forEach((task, number) => {
    const record = { id: "" };
    step(at(-3, "07:30", number), async () => {
      const subject = task.customer !== undefined ? { type: "CUSTOMER", id: made.customers[task.customer].id } : null;
      record.id = (await run.run(ANNA, saveTask, { input: { title: task.title, assigneeId: await memberOf(task.who), dueAt: at(task.due, task.dueAt), subject } })).id;
    });
    if (task.done) step(until(task.due, task.dueAt, -30), async () => void (await run.run(task.who === "specialist" ? { member: DEMO_LOGINS.specialist.id } : ANNA, completeTask, { id: record.id })));
  });

  // -------------------------------------------------------------------------------------------------------------------
  // Leads of the last days in each open stage of the pipeline.

  LEADS.forEach((entry) => {
    const person = prospectOfYear(entry.number);
    const lead = { id: "" };
    step(until(entry.day, "09:15", entry.number - 70), async () => {
      lead.id = (
        await run.run(BEN, saveLead, {
          input: { sourceId: await kit.sourceId(entry.source), contactName: person.name, contactPhone: person.phone, contactEmail: person.email, need: entry.need },
        })
      ).id;
      if (entry.stage === "new") return;
      await run.run(BEN, contactLead, { id: lead.id });
      if (entry.stage === "qualified") await run.run(BEN, qualifyLead, { id: lead.id });
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  // Quotes of the last days: drafts, sent and opened by the customer.

  QUOTES.forEach((entry, number) => {
    const quote = { id: "" };
    const day = Math.max(entry.day, AFTER_TOUR_DAY);
    const known = CUSTOMERS[entry.customer];
    step(
      until(day, "11:30", number * 7),
      async () => {
        const customer = made.customers[entry.customer];
        const lead = await run.run(ANNA, saveLead, {
          input: {
            sourceId: await kit.sourceId("Phone"),
            customerId: customer.id,
            contactName: known.contactName ?? known.name,
            contactPhone: known.phone,
            contactEmail: known.email,
            need: `${entry.services[0]} at ${known.address.line1}.`,
          },
        });
        const lines = [];
        for (const [index, name] of entry.services.entries()) {
          lines.push({ catalogItemId: await serviceId(name), quantity: LINE_ONE, ...(index === 0 && entry.discount ? { discount: kit.money(entry.discount) } : {}) });
        }
        quote.id = (
          await run.run(ANNA, saveQuote, {
            input: { leadId: lead.id, customerId: customer.id, locationId: made.locationId, addressId: customer.addressId, lines, validUntil: addDays(kit.dayOf(day), QUOTE_VALID_DAYS) },
          })
        ).id;
        if (entry.state !== "draft") await run.run(ANNA, submitQuote, { id: quote.id });
      },
      { takes: { quote: 1 } },
    );
    if (entry.state === "viewed") step(until(day + 1, "19:30", number), async () => void (await run.run("customer", viewQuote, { id: quote.id })));
  });

  return steps;
}
