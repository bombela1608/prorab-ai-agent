import { aiContext, runTool } from "@/modules/ai/run/tools";
import { demoModel } from "@/modules/ai/model/demo";
import { saveAiAgent } from "@/modules/ai/commands";
import { acceptConversation, resolveConversation, sendMessage } from "@/modules/conversations/commands";
import { confirmProposal } from "@/modules/conversations/book";
import { PROPOSAL_KIND } from "@/modules/conversations/proposal";
import { receiveVisitorMessage } from "@/modules/conversations/visitor";
import { newId } from "@/platform/ids";
import { DEMO_LOGINS, prospectOfYear } from "./data";
import type { Actor } from "./runner";
import type { Step } from "./script";
import type { YearKit } from "./year";

// The assistant at work in the last week (PILOT-B11, shown by the block Assistant of PILOT-F7.D20): the owner switches
// AI on a week ago; then each day AI answers questions alone, hands some conversations to a person, and books visits
// through its card. The answers are written here and given by the demo model, so the copy needs no provider. They name
// no price and no time, so the checks of each answer let them through.

const ANNA: Actor = { member: DEMO_LOGINS.owner.id };

/** The days of the week in which the assistant works, from the oldest; 0 is today. */
const ASSISTANT_DAYS = [-6, -5, -4, -3, -2, -1, 0];
/** Days ahead of today in which the visits that AI books lie: after the visits of the year script (at most 14 days). */
const BOOKED_FROM_DAY = 16;
const BOOKED_TO_DAY = 22;

/** Questions that AI answers alone, with its answer. */
const ANSWERED: { question: string; answer: string }[] = [
  { question: "Do you fix tankless water heaters?", answer: "Yes, we repair tankless water heaters of all common brands. You can book a visit right here in the chat." },
  { question: "Do I need to be home for a drain cleaning?", answer: "Someone needs to let our technician in. You do not need to stay for the whole visit." },
  { question: "Do you give a warranty on repairs?", answer: "Yes, our repairs come with a warranty on parts and work. The technician explains it at the visit." },
  { question: "Do you also work in Santa Monica?", answer: "Yes, we work in Santa Monica and on the whole west side." },
  { question: "¿Hablan español?", answer: "Sí, hablamos español. ¿En qué le podemos ayudar?" },
  { question: "Do you clean up after the work?", answer: "Yes, the technician cleans the work area before leaving." },
  { question: "How can I pay?", answer: "You can pay by card or by bank transfer after the visit. The invoice comes by email." },
  { question: "A pipe burst in my garage. What should I do first?", answer: "Close the main water valve first, then tell us your address here. We send someone as soon as we can." },
  { question: "Can you check why my water pressure is low?", answer: "Yes, our technicians check the pressure and look for leaks or a failing valve. You can book a visit here in the chat." },
  { question: "Do you replace garbage disposals?", answer: "Yes, we replace garbage disposals and take the old one away." },
  { question: "Can I send you a photo of the leak?", answer: "Yes, a photo helps. Our team looks at it when they plan your visit." },
  { question: "Do you work on weekends?", answer: "Yes, our team works on weekends too. You can see the free times when you book here in the chat." },
  { question: "Is the camera check of a drain worth it?", answer: "It shows what blocks the pipe, so the technician fixes the cause and not only the symptom." },
  { question: "Do you install water softeners?", answer: "Yes, we install water softeners and show you how to look after them." },
];

/** Conversations that AI hands to a person: why, what it tells the person, and what the visitor reads. */
const HANDED: { question: string; reason: string; summary: string; follow: string }[] = [
  { question: "I want to complain about the last visit, the sink still drips.", reason: "complaint", summary: "Unhappy with a repair: the sink still drips after the visit.", follow: "Sorry about that. We send the technician back at no cost. Which day suits you?" },
  { question: "Can I talk to someone about a quote for a new bathroom?", reason: "requested", summary: "Wants a quote for a new bathroom and asked for a person.", follow: "Hi, Anna here. Happy to help with the bathroom. Can you send a few photos?" },
  { question: "Can you install a solar water heater on a flat roof?", reason: "low_confidence", summary: "Asks about a solar water heater on a flat roof; the documents do not say.", follow: "Hi, Anna here. Yes, we can. I will call you to plan a visit." },
  { question: "My landlord pays, can you send the invoice to him?", reason: "requested", summary: "The landlord pays: the invoice should go to another person.", follow: "Of course. Send me the name and email of your landlord, and we invoice him." },
];

/** Visits that AI books: the service and the address of the visitor. */
const BOOKED: { service: string; ask: string; prospect: number; address: { line1: string; city: string; region: string; postalCode: string; country: string } }[] = [
  { service: "Drain cleaning", ask: "My kitchen drain is slow. Can someone come to clean it?", prospect: 90, address: { line1: "214 Lake Ave", city: "Pasadena", region: "CA", postalCode: "91101", country: "US" } },
  { service: "Camera check", ask: "Can you check my sewer line with a camera?", prospect: 91, address: { line1: "77 Elm St", city: "Glendale", region: "CA", postalCode: "91203", country: "US" } },
  { service: "Water heater repair", ask: "My water heater makes a loud noise. Can you repair it?", prospect: 92, address: { line1: "1450 Sunset Ave", city: "Los Angeles", region: "CA", postalCode: "90026", country: "US" } },
];

const PROPOSAL_TEXT = "I held this time for you. Press the button on the card to book it.";
const HANDOVER_TEXT = "I am handing you to a person of our team now.";

/** The steps of the assistant's week. */
export function assistantSteps(kit: YearKit): Step[] {
  const { run, at, made } = kit;
  const steps: Step[] = [];
  const step = (time: Date, body: () => Promise<void>, extra: Pick<Step, "takes"> = {}) => steps.push({ at: time, run: body, ...extra });
  /** A time of `day`, but never after the build: the chats of today happen in the last hours. */
  const when = (day: number, time: string, plusMinutes: number) => {
    const wanted = at(day, time, plusMinutes);
    return wanted > kit.now ? kit.recent(120 - plusMinutes) : wanted;
  };
  let visitors = 0;
  const channel = () => ({ channelId: made.widgetId, visitorHash: `demo-ai-visitor-${(visitors += 1)}` });
  const ask = (visitor: { channelId: string; visitorHash: string }, body: string) => run.run("visitor", receiveVisitorMessage, { ...visitor, clientId: newId(), body });

  // The owner switches the assistant on, always on duty.
  step(at(ASSISTANT_DAYS[0] - 1, "18:00"), async () => {
    const agent = await run.read((tx) => tx.aiAgent.findFirstOrThrow({ select: { id: true, version: true } }));
    await run.run(ANNA, saveAiAgent, { id: agent.id, input: { enabled: true, operatingHours: { mode: "always" } }, version: agent.version });
  });

  ASSISTANT_DAYS.forEach((day, index) => {
    // Two questions that AI answers alone.
    for (const [number, time] of (["08:40", "13:10"] as const).entries()) {
      const chat = ANSWERED[(index * 2 + number) % ANSWERED.length];
      step(when(day, time, number * 7), async () => {
        demoModel(run.tenantId).write({ text: chat.answer });
        await ask(channel(), chat.question);
      });
    }
    // One that AI hands to a person, who takes it and answers.
    const handed = HANDED[index % HANDED.length];
    step(when(day, "11:20", 3), async () => {
      demoModel(run.tenantId).write({ toolCalls: [{ id: newId(), name: "request_person", arguments: { reason: handed.reason, summary: handed.summary } }] }, { text: HANDOVER_TEXT });
      const { conversationId } = await ask(channel(), handed.question);
      await run.run(ANNA, acceptConversation, { id: conversationId });
      await run.run(ANNA, sendMessage, { conversationId, body: handed.follow });
      await run.run(ANNA, resolveConversation, { id: conversationId });
    });
  });

  // Every other day a visit that AI books through its card, which the visitor confirms.
  BOOKED.forEach((booking, number) => {
    const day = ASSISTANT_DAYS[1 + number * 2];
    step(when(day, "16:30", number), async () => {
      const visitor = channel();
      const serviceId = await run.read(async (tx) => (await tx.catalogItem.findFirstOrThrow({ where: { name: booking.service }, select: { id: true } })).id);
      const agentId = await run.read(async (tx) => (await tx.aiAgent.findFirstOrThrow({ select: { id: true } })).id);
      // The time that find_times offers then, as the model would read it before it proposes.
      const scope = { tenantId: run.tenantId, context: aiContext(run.tenantId, agentId, newId(), run.time), now: run.time, zone: kit.timeZone, conversationId: null };
      const found = (await runTool(scope, "find_times", { serviceIds: [serviceId], from: kit.dayOf(BOOKED_FROM_DAY), to: kit.dayOf(BOOKED_TO_DAY) })).result as { times?: { startsAt: string }[] };
      const startsAt = found.times?.[number % Math.max(1, found.times.length)]?.startsAt;
      if (!startsAt) throw new Error(`The demo finds no free time for ${booking.service}.`);
      demoModel(run.tenantId).write(
        { toolCalls: [{ id: newId(), name: "propose_booking", arguments: { serviceIds: [serviceId], startsAt, address: booking.address } }] },
        { text: PROPOSAL_TEXT },
      );
      const { conversationId } = await ask(visitor, booking.ask);
      const card = await run.read((tx) => tx.message.findFirstOrThrow({ where: { conversationId, kind: PROPOSAL_KIND }, orderBy: { createdAt: "desc" }, select: { id: true } }));
      const person = prospectOfYear(booking.prospect);
      await run.run("visitor", confirmProposal, { ...visitor, proposalId: card.id, name: person.name, phone: person.phone });
      // The booking makes an order, so it takes a number before SO-512 of the tour.
    }, { takes: { sales_order: 1 } });
  });
  return steps;
}
