import type { GraphQLFieldResolver } from "graphql";
import { agentChanges, ALWAYS, DEFAULT_AGENT_NAME } from "@/modules/ai/rules";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import { addDays, dateInZone, zonedToUtcOrThrow } from "@/platform/time/zones";
import { formatAddress, formatMoney } from "@/ui/format";
import { searchKnowledge } from "./knowledge";
import type { MockRecord, Store } from "./store";

// The mock of the AI agent of PILOT-B3, for /settings/assistant of PILOT-F3. Like the server, every company has one
// agent for its customers, switched off; the mock makes it on the first read. A save checks the same rules.
// aiAgentTry answers by rules in place of a model: a service named in the question gets its price and a card for the
// next workday, else the best passage of a customer document answers, else a person is asked. It books nothing.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

const MOCK_AGENT_TIME = "2026-12-01T09:00:00.000Z";
const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });

/** The test chat offers the next workday at this time of the company, as the mock has no free times of its own. */
const TRY_TIME = "10:00";
/** Passages shown under an answer of the test chat. */
const TRY_CITATIONS = 3;
const GREETING: Record<string, string> = { friendly: "Hi! ", formal: "Good day. ", neutral: "" };
const PRICE_WORDS = /\b(price|prices|cost|costs|how much)\b/i;

/** Id of the agent of alpha, so tests and specs can find it. */
export const MOCK_AGENT_ID = "01960000-0000-7000-8000-0000000a1001";

/** The agent that every company gets, switched off. */
const defaultAgent = (id: string, currency: string): MockRecord => ({
  __typename: "AiAgent",
  id,
  createdAt: MOCK_AGENT_TIME,
  updatedAt: MOCK_AGENT_TIME,
  version: 1,
  name: DEFAULT_AGENT_NAME,
  audience: "CUSTOMER",
  enabled: false,
  tone: "friendly",
  operatingHours: ALWAYS,
  instructions: null,
  allowedTools: [],
  handoffThreshold: 0.7,
  dailyCostLimit: null,
  currency,
});

/** The agent of alpha, in place of generated examples. */
export function aiRecords(currency: string): Record<string, MockRecord[]> {
  return { AiAgent: [defaultAgent(MOCK_AGENT_ID, currency)] };
}

/** The agent of the company; a company of a test gets it on the first read, as the server makes it at creation. */
const agentOf = (store: Store, currency: string): MockRecord => store.all("AiAgent")[0] ?? store.put(defaultAgent(newId(), currency));

export function aiResolvers(deps: { storeOf: (tenantId: string) => Store; currencyOf: (tenantId: string) => string }): { Query: Record<string, Resolver>; Mutation: Record<string, Resolver> } {
  return {
    Query: {
      aiAgents: (_parent, _args, context) => {
        const { tenantId } = allowed(context, "ai.read");
        return [agentOf(deps.storeOf(tenantId), deps.currencyOf(tenantId))];
      },
      aiResults: (_parent, args, context) => {
        const { tenantId } = allowed(context, "ai.read");
        return resultsOf(deps.storeOf(tenantId), args.period as { from: string; to: string });
      },
    },
    Mutation: {
      aiAgentTry: (_parent, args, context) => {
        const { tenantId } = allowed(context, "ai.manage");
        const store = deps.storeOf(tenantId);
        const currency = deps.currencyOf(tenantId);
        const saved = agentOf(store, currency);
        if (saved.id !== String(args.id)) return { aiTry: null, errors: [error("NOT_FOUND", null, "No assistant has this id.", ["id"])] };
        const result = agentChanges(args.input as Record<string, unknown>);
        if (!result.ok) return { aiTry: null, errors: result.errors.map((problem) => error("VALIDATION", problem.reason, problem.message, ["input", problem.field])) };
        const messages = args.messages as { fromCustomer: boolean; body: string }[];
        const question = messages.at(-1);
        if (!question?.fromCustomer || !question.body.trim()) {
          return { aiTry: null, errors: [error("VALIDATION", "no_question", "The last message must be a question of the customer.", ["messages"])] };
        }
        const agent = { ...saved, ...result.changes };
        return { aiTry: tryAnswer(store, agent, question.body, messages.filter((message) => message.fromCustomer).length === 1, currency), errors: [] };
      },
      aiAgentSave: (_parent, args, context) => {
        const { tenantId } = allowed(context, "ai.manage");
        const store = deps.storeOf(tenantId);
        agentOf(store, deps.currencyOf(tenantId));
        const agent = store.get("AiAgent", String(args.id));
        if (!agent) return { aiAgent: null, errors: [error("NOT_FOUND", null, "No assistant has this id.", ["id"])] };
        if (typeof args.version === "number" && args.version !== agent.version) {
          return { aiAgent: agent, errors: [error("CONFLICT", "version_old", "The assistant was changed in the meantime.")] };
        }
        const result = agentChanges(args.input as Record<string, unknown>);
        if (!result.ok) return { aiAgent: null, errors: result.errors.map((problem) => error("VALIDATION", problem.reason, problem.message, ["input", problem.field])) };
        Object.assign(agent, result.changes, { updatedAt: new Date().toISOString(), version: Number(agent.version) + 1 });
        return { aiAgent: agent, errors: [] };
      },
    },
  };
}

/** The next day after today, in the zone, that is not a Saturday or Sunday. */
function nextWorkday(zone: string, now: Date): string {
  let day = addDays(dateInZone(now, zone), 1);
  while ([0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay())) day = addDays(day, 1);
  return day;
}

/** The answer of the test chat to one question, with the settings of the form. Nothing is stored. */
function tryAnswer(store: Store, agent: MockRecord, question: string, first: boolean, currency: string, now = new Date()) {
  const start = (GREETING[String(agent.tone)] ?? "") + (first ? `I am ${String(agent.name)}. ` : "");
  const citations = searchKnowledge(store, question, "CUSTOMER").slice(0, TRY_CITATIONS);
  const asked = question.toLowerCase();
  const services = store.all("CatalogItem").filter((item) => item.kind === "SERVICE" && !item.archivedAt);
  const service = services.find((item) => asked.includes(String(item.name).toLowerCase()));
  const answer = (body: string, proposal: MockRecord | null = null, handoffReason: string | null = null) => ({ __typename: "AiTry", body: start + body, proposal, handoffReason, citations });

  if (service) {
    const price = service.basePrice as { amount: string; currency: string } | null;
    if (!price) return answer(`I will ask a person about the price of ${String(service.name)}.`, null, "no_price");
    const location = store.all("Location").find((item) => !item.archivedAt);
    const zone = String(location?.timeZone ?? "UTC");
    const proposal = {
      __typename: "AiTryProposal",
      id: newId(),
      action: "BOOK",
      state: "OPEN",
      services: [String(service.name)],
      startsAt: zonedToUtcOrThrow(nextWorkday(zone, now), TRY_TIME, zone).toISOString(),
      timeZone: zone,
      // A service at the place of the company happens at its address; at the customer's, the customer gives it.
      address: service.place === "LOCATION" && location ? formatAddress(location.address as Parameters<typeof formatAddress>[0]) : null,
      price: { __typename: "Money", amount: price.amount, currency: price.currency ?? currency },
      missing: ["NAME", "PHONE"],
    } as MockRecord;
    return answer(`${String(service.name)} costs ${formatMoney(price.amount, price.currency ?? currency)}. Please check the time below and confirm.`, proposal);
  }
  if (PRICE_WORDS.test(question) && services.length === 0) return answer("I cannot name a price yet. I will ask a person from the team.", null, "no_price");
  if (citations.length > 0) return answer(citations[0].excerpt);
  return answer("I do not know this yet. I will ask a person from the team.", null, "no_answer");
}

/** Statuses in which a person has the conversation: it was handed over. */
const WITH_PERSON = new Set(["HUMAN_QUEUED", "HUMAN_ACTIVE"]);

/**
 * The conversations created in the period, and those that AI solved alone: at least one answer of AI and no handover
 * to a person (a handoff, a person has it, or a member answered the customer).
 */
export function resultsOf(store: Store, period: { from: string; to: string }) {
  const from = Date.parse(period.from);
  const to = Date.parse(period.to);
  const conversations = store.all("Conversation").filter((record) => {
    const created = Date.parse(String(record.createdAt));
    return created >= from && created < to;
  });
  const messages = store.all("Message");
  const solvedAlone = conversations.filter((conversation) => {
    const own = messages.filter((message) => message.conversationId === conversation.id && !message.isInternal);
    const authorType = (message: MockRecord) => (message.author as { type: string }).type;
    const answeredByAi = own.some((message) => authorType(message) === "AI");
    const handedOver = conversation.handoff != null || WITH_PERSON.has(String(conversation.status)) || own.some((message) => authorType(message) === "MEMBER");
    return answeredByAi && !handedOver;
  });
  return { __typename: "AiResults", conversations: conversations.length, solvedAlone: solvedAlone.length };
}
