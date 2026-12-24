import { saveAiRequest } from "@/modules/conversations";
import { searchKnowledge, type Citation } from "@/modules/knowledge";
import { MESSAGE_MAX } from "@/modules/conversations/rules";
import type { CommandScope } from "@/platform/commands";
import { readSlots } from "@/modules/schedule";
import type { RequestContext } from "@/platform/context";
import { AppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import { DAY_MS, HOUR_MS } from "@/platform/time/units";
import { addDays, dateInZone, isCalendarDate, zonedToUtcOrThrow } from "@/platform/time/zones";
import type { ModelTool } from "../model";
import { officeState } from "../availability";
import type { ProposalCard } from "@/modules/conversations/proposal";
import { proposeBooking, ProposalRefusal } from "./propose";
import { localNow } from "./time";
import { HANDOFF_SUMMARY_MAX, PERSON_REASONS, FIND_SERVICES_RESULTS, FIND_TIMES_DAYS_MAX, FIND_TIMES_RESULTS, ONLINE_EARLIEST_HOURS, ONLINE_LATEST_DAYS } from "../rules";

// The tools that read (PILOT-B3.3): passages for customers, active services with their prices, and free times. The
// model never names the company or the customer: every tool takes them from the run (docs/multi-tenancy.md#ai).

/** What a tool knows of its run. */
export interface ToolScope {
  tenantId: string;
  /** The context of the actor `ai`, with the permissions of its tools. */
  context: RequestContext;
  now: Date;
  /** The time zone of the company: dates of the model and of the customer are dates there. */
  zone: string;
  /** The conversation of the run; null in the test chat, where `save_request` saves nothing. */
  conversationId: string | null;
}

/** What a tool returns: its result for the model, and the passages it found, which the run cites. */
export interface ToolResult {
  result: Record<string, unknown>;
  citations?: Citation[];
  /** `request_person` asks for a person: the run hands over after its last sentence. */
  person?: PersonRequest;
  /** `propose_booking` made a card: the run shows it after its answer. */
  proposal?: ProposalCard;
}

/** A handover that the model asked for, with the reason of the handoff and its summary for the person. */
export interface PersonRequest {
  reason: string;
  summary: string;
}

/** A wrong call of the model, such as an unknown service. The model reads the message and may try again. */
class ToolRefusal extends Error {}

/** The permissions of the actor `ai`: it reads services, prices and free times, as its tools need, and nothing else. */
export const AI_PERMISSIONS: ReadonlySet<string> = new Set(["catalog.read", "schedule.read"]);

/** The context of the actor `ai` of an agent. AI calls the same commands and reads as staff (PILOT-B3, decided). */
export function aiContext(tenantId: string, agentId: string, requestId: string, now: Date): RequestContext {
  return { tenantId, actor: { type: "ai", id: agentId }, requestId, now, can: (permission) => AI_PERMISSIONS.has(permission) };
}

const SERVICE = "service";

/** An amount in cents as the customer reads it, such as "120.00 USD". */
const priceText = (amount: bigint, currency: string) => `${(Number(amount) / 100).toFixed(2)} ${currency}`;

/** The tools that call a person and save a request (PILOT-B3.5), and the card of a booking (PILOT-B3.6). */
export const ACT_TOOLS: ModelTool[] = [
  {
    name: "propose_booking",
    description:
      "Shows the customer a card with the button that books a time, after your answer. It holds the time for a few minutes. Use it once the customer chose the services and a time from find_times; for a visit at the customer's address, ask for the address first. It does not book: only the button does.",
    parameters: {
      type: "object",
      properties: {
        serviceIds: { type: "array", items: { type: "string" }, description: "The ids that find_services gave." },
        startsAt: { type: "string", description: "The startsAt of a time that find_times gave." },
        address: {
          type: "object",
          description: "For a visit at the customer's address.",
          properties: { line1: { type: "string" }, line2: { type: "string" }, city: { type: "string" }, region: { type: "string" }, postalCode: { type: "string" } },
        },
      },
      required: ["serviceIds", "startsAt"],
    },
  },
  {
    name: "request_person",
    description:
      "Hands the conversation to a person of the company, after your answer. Use it when the customer asks for a person, complains, or when you are not sure. The result says whether the office is open and whether you must ask for a phone or email; say this in your answer.",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", enum: [...PERSON_REASONS], description: "requested: the customer asked; complaint; low_confidence: you are not sure." },
        summary: { type: "string", description: "For the person: what the customer wants, what is known, what you tried. A few sentences." },
      },
      required: ["reason", "summary"],
    },
  },
  {
    name: "save_request",
    description: "Saves the request of a customer who does not book now, with their name, phone or email and need, so the company contacts them.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
        need: { type: "string", description: "What the customer needs, in a sentence or two." },
      },
      required: ["need"],
    },
  },
];

/** The tools, as the model reads them. Their descriptions come first in each request with the rules, and are cached. */
export const READ_TOOLS: ModelTool[] = [
  {
    name: "search_knowledge",
    description: "Searches the documents of the company for customers. Use it for every question about the company, its rules and its work.",
    parameters: { type: "object", properties: { question: { type: "string", description: "The question, in the words of the customer." } }, required: ["question"] },
  },
  {
    name: "find_services",
    description:
      "Lists the services that customers can book, with price, duration and whether the visit is at the customer's address. A service without a price has its price on request.",
    parameters: { type: "object", properties: { search: { type: "string", description: "Words of the name, or empty for all services." } } },
  },
  {
    name: "find_times",
    description: "Finds free start times for services, as dates and times of the company. Use the ids that find_services gave.",
    parameters: {
      type: "object",
      properties: {
        serviceIds: { type: "array", items: { type: "string" } },
        from: { type: "string", description: "The first day, YYYY-MM-DD. Empty for today." },
        to: { type: "string", description: `The last day, YYYY-MM-DD, at most ${FIND_TIMES_DAYS_MAX} days after the first.` },
      },
      required: ["serviceIds"],
    },
  },
];

/**
 * Runs one call of a tool. A wrong call answers `{ error }` for the model; a failure of the database is thrown, as any
 * defect. Cost: search_knowledge one call of the embedding service and one query; find_services two queries;
 * find_times the reads of `slots`.
 */
export async function runTool(scope: ToolScope, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  try {
    if (name === "search_knowledge") return await searchKnowledgeTool(scope, args);
    if (name === "find_services") return { result: await findServices(scope, args) };
    if (name === "find_times") return { result: await findTimes(scope, args) };
    if (name === "request_person") return await requestPersonTool(scope, args);
    if (name === "propose_booking") {
      const { card, result } = await proposeBooking(scope, args);
      return { result, proposal: card };
    }
    if (name === "save_request") return { result: await saveRequestTool(scope, args) };
    throw new ToolRefusal(`There is no tool ${name}.`);
  } catch (error) {
    if (error instanceof ToolRefusal || error instanceof ProposalRefusal) return { result: { error: error.message } };
    if (error instanceof AppError && error.code === "VALIDATION") return { result: { error: error.message } };
    throw error;
  }
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

async function searchKnowledgeTool(scope: ToolScope, args: Record<string, unknown>): Promise<ToolResult> {
  const question = text(args.question);
  if (!question) throw new ToolRefusal("Give the question.");
  // Customers see only documents for customers, never those for staff.
  const citations = await searchKnowledge(scope.tenantId, question, "customer");
  return {
    result: { passages: citations.map((citation) => ({ document: citation.documentTitle, heading: citation.heading, text: citation.excerpt })) },
    citations,
  };
}

/** Active services by name, with the price of the list "Standard". A price of zero is on request (PILOT-B3). */
async function findServices(scope: ToolScope, args: Record<string, unknown>) {
  const search = text(args.search);
  return withTenant(scope.tenantId, async (tx) => {
    const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: scope.tenantId }, select: { currency: true } });
    const rows = await tx.catalogItem.findMany({
      where: { kind: SERVICE, archivedAt: null, ...(search ? { name: { contains: search, mode: "insensitive" } } : {}) },
      include: { prices: { where: { priceList: { isDefault: true } }, orderBy: { minQuantity: "asc" }, take: 1 } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: FIND_SERVICES_RESULTS,
    });
    return {
      services: rows.map((row) => {
        const amount = row.prices[0]?.amount ?? BigInt(0);
        return {
          id: row.id,
          name: row.name,
          description: row.description,
          price: amount > BigInt(0) ? priceText(amount, currency) : null,
          priceOnRequest: amount <= BigInt(0),
          durationMinutes: row.durationMinutes,
          atCustomerAddress: row.place !== "location",
        };
      }),
    };
  });
}

/**
 * Free start times for services, in the days asked, between 2 hours and 60 days from now (PILOT-B3), at the oldest
 * location of the company until PILOT-B6 adds areas. The earliest free start of each hour, at most FIND_TIMES_RESULTS.
 */
async function findTimes(scope: ToolScope, args: Record<string, unknown>) {
  const serviceIds = Array.isArray(args.serviceIds) ? [...new Set(args.serviceIds.map(String))] : [];
  if (serviceIds.length === 0) throw new ToolRefusal("Give the ids of the services from find_services.");
  if (!serviceIds.every(isUuid)) throw new ToolRefusal("An id of a service is not valid. Use the ids that find_services gave.");
  const active = await withTenant(scope.tenantId, (tx) => tx.catalogItem.count({ where: { id: { in: serviceIds }, kind: SERVICE, archivedAt: null } }));
  if (active !== serviceIds.length) throw new ToolRefusal("A service does not exist. Use the ids that find_services gave.");

  const today = dateInZone(scope.now, scope.zone);
  const first = text(args.from) || today;
  if (!isCalendarDate(first)) throw new ToolRefusal("The first day must be a date as YYYY-MM-DD.");
  const last = text(args.to) || addDays(first, FIND_TIMES_DAYS_MAX - 1);
  if (!isCalendarDate(last) || last < first) throw new ToolRefusal("The last day must be a date as YYYY-MM-DD, not before the first day.");
  if (addDays(first, FIND_TIMES_DAYS_MAX) <= last) throw new ToolRefusal(`Ask for at most ${FIND_TIMES_DAYS_MAX} days at a time.`);

  const earliest = new Date(scope.now.getTime() + ONLINE_EARLIEST_HOURS * HOUR_MS);
  const latest = new Date(scope.now.getTime() + ONLINE_LATEST_DAYS * DAY_MS);
  const from = new Date(Math.max(zonedToUtcOrThrow(first, "00:00", scope.zone).getTime(), earliest.getTime()));
  const to = new Date(Math.min(zonedToUtcOrThrow(addDays(last, 1), "00:00", scope.zone).getTime(), latest.getTime()));
  if (to <= from) return { times: [], note: `Times can be booked from ${ONLINE_EARLIEST_HOURS} hours to ${ONLINE_LATEST_DAYS} days from now.` };

  const slots = (await readSlots(scope.context, { search: { catalogItemIds: serviceIds, period: { from, to } } })) as { startsAt: Date }[];
  const times: { date: string; weekday: string; time: string; startsAt: string }[] = [];
  const hours = new Set<string>();
  for (const slot of slots) {
    const local = localNow(slot.startsAt, scope.zone);
    const hour = `${local.date} ${local.time.slice(0, 2)}`;
    if (hours.has(hour)) continue;
    hours.add(hour);
    times.push({ ...local, startsAt: slot.startsAt.toISOString() });
    if (times.length === FIND_TIMES_RESULTS) break;
  }
  return { times };
}

/** The scope of the commands of a tool: the actor `ai` of the run, in a transaction of the company. */
const commandScope = (scope: ToolScope, tx: CommandScope["tx"]): CommandScope => ({
  tx,
  tenantId: scope.tenantId,
  actor: scope.context.actor,
  requestId: scope.context.requestId,
  now: scope.now,
  can: scope.context.can,
});

/**
 * The model asks for a person. Nothing changes yet: the run hands over after its last sentence, so a newer message or a
 * takeover still stops it. The result tells whether the office is open, when it opens, and whether a contact is needed.
 * Cost: one read of the locations; in a conversation one read of its contact.
 */
async function requestPersonTool(scope: ToolScope, args: Record<string, unknown>): Promise<ToolResult> {
  const reason = text(args.reason);
  if (!(PERSON_REASONS as readonly string[]).includes(reason)) throw new ToolRefusal(`The reason is one of ${PERSON_REASONS.join(", ")}.`);
  const summary = text(args.summary).slice(0, HANDOFF_SUMMARY_MAX);
  if (!summary) throw new ToolRefusal("Give a summary for the person.");
  const { office, contact } = await withTenant(scope.tenantId, async (tx) => ({
    office: await officeState(tx, scope.now),
    contact: scope.conversationId
      ? await tx.conversation.findUniqueOrThrow({ where: { id: scope.conversationId }, select: { visitorPhone: true, visitorEmail: true } })
      : null,
  }));
  return {
    result: {
      handedOver: true,
      officeOpen: office.open,
      opensAt: office.opensAt ? localNow(office.opensAt, scope.zone) : null,
      contactNeeded: !contact?.visitorPhone && !contact?.visitorEmail,
    },
    person: { reason, summary },
  };
}

/**
 * Saves name, contact and need, and makes the lead of the conversation, at once. The test chat saves nothing. A run that
 * is cancelled later, because the customer wrote again or a person took over, keeps what it saved: the customer gave the
 * contact, and the next run or the person goes on from it (review of #686, decided by team in owner's absence). Cost:
 * see saveAiRequest.
 */
async function saveRequestTool(scope: ToolScope, args: Record<string, unknown>) {
  const input = { name: text(args.name) || null, phone: text(args.phone) || null, email: text(args.email) || null, need: text(args.need).slice(0, MESSAGE_MAX) || null };
  if (!scope.conversationId) return { saved: true };
  const conversationId = scope.conversationId;
  const saved = await withTenant(scope.tenantId, (tx) => saveAiRequest(commandScope(scope, tx), { conversationId, ...input }));
  if (!saved.ok) throw new ToolRefusal(saved.errors.map((error) => error.message).join(" "));
  return { saved: true };
}
