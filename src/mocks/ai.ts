import type { GraphQLFieldResolver } from "graphql";
import { agentChanges, ALWAYS, DEFAULT_AGENT_NAME } from "@/modules/ai/rules";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { newId } from "@/platform/ids";
import { DAY_MS } from "@/platform/time/units";
import type { MockRecord, Store } from "./store";

// The mock of the AI agent of PILOT-B3, for /settings/assistant of PILOT-F3. Like the server, every company has one
// agent for its customers, switched off; the mock makes it on the first read. A save checks the same rules.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

const MOCK_AGENT_TIME = "2026-12-01T09:00:00.000Z";
const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });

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

/** Conversations of each of the last days in the mock, oldest first, so the block Assistant (PILOT-F7.D20) has data. */
const MOCK_DAY_CONVERSATIONS = [3, 5, 2, 4, 6, 3, 2];

/**
 * `aiResults` of the mock: the days of the period with a fixed number of conversations each, one of them handed over,
 * three bookings, and the cost of today for billing.read, as the server counts them.
 */
function mockResults(period: { from: string; to: string }, canSeeCost: boolean) {
  const from = new Date(period.from).getTime();
  const count = Math.max(1, Math.round((new Date(period.to).getTime() - from) / DAY_MS));
  const days = Array.from({ length: count }, (_, index) => {
    const conversations = MOCK_DAY_CONVERSATIONS[index % MOCK_DAY_CONVERSATIONS.length];
    return { date: new Date(from + index * DAY_MS).toISOString().slice(0, 10), conversations, solvedAlone: conversations - 1, handedOver: 1 };
  });
  const sum = (key: "conversations" | "solvedAlone" | "handedOver") => days.reduce((total, day) => total + day[key], 0);
  return { conversations: sum("conversations"), solvedAlone: sum("solvedAlone"), handedOver: sum("handedOver"), bookings: 3, days, costToday: canSeeCost ? { spent: "0.0124", limit: "1.0000" } : null };
}

export function aiResolvers(deps: { storeOf: (tenantId: string) => Store; currencyOf: (tenantId: string) => string }): { Query: Record<string, Resolver>; Mutation: Record<string, Resolver> } {
  return {
    Query: {
      aiAgents: (_parent, _args, context) => {
        const { tenantId } = allowed(context, "ai.read");
        return [agentOf(deps.storeOf(tenantId), deps.currencyOf(tenantId))];
      },
      aiResults: (_parent, args, context) => {
        allowed(context, "ai.read");
        const reader = allowed(context, "conversation.read");
        return mockResults(args.period as { from: string; to: string }, reader.can("billing.read"));
      },
    },
    Mutation: {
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
