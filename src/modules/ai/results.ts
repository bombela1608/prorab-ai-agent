import type { Prisma } from "@/generated/prisma/client";
import { conversationsByIds } from "@/modules/conversations";
import type { RequestContext } from "@/platform/context";
import { AppError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { pageCursor, pageSize } from "@/platform/paging";
import { withTenant } from "@/platform/tenancy";
import { agentOf } from "./queries";

// The results and the runs of AI for docs/api/graphql/staff/02-pilot.graphql (PILOT-B3, decided on #411).

/** Statuses of a conversation that a person holds: it waits for one or one answers it. */
const WITH_PERSON = ["human_queued", "human_active"];

/** `ai_run.cost_micros` per cent of `Money`. */
const MICROS_PER_CENT = BigInt(10_000);

type Period = { from: Date; to: Date };

/** A `DateTimeRange`, checked: both ends are times and `from` is before `to`. */
function periodOf(value: unknown): Period | null {
  if (value == null) return null;
  const range = value as { from: unknown; to: unknown };
  const from = new Date(range.from as string);
  const to = new Date(range.to as string);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) throw new AppError("VALIDATION", "The period must start before it ends.");
  return { from, to };
}

/** An id of a filter, checked: the column is a UUID, and the database refuses anything else as an internal error. */
function filterId(value: unknown, what: string): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !isUuid(value)) throw new AppError("VALIDATION", `The id of the ${what} is not valid.`);
  return value;
}

/**
 * `aiResults`: the customer conversations created in the period, without spam, and of them those with at least one answer
 * of AI and no handover to a person. A handover is a handoff, a status that a person holds, or an answer of a member to the
 * customer: a person who answers took the conversation over (decided on #411). Cost: one transaction of two counts over the conversations of the company, each
 * with a lookup of messages by conversation and of handovers.
 */
export function readAiResults(context: RequestContext, args: Record<string, unknown>) {
  const period = periodOf(args.period)!;
  const started: Prisma.ConversationWhereInput = { audience: "customer", isSpam: false, createdAt: { gte: period.from, lt: period.to } };
  return withTenant(context.tenantId, async (tx) => ({
    conversations: await tx.conversation.count({ where: started }),
    solvedAlone: await tx.conversation.count({
      where: {
        AND: [
          started,
          { status: { notIn: WITH_PERSON } },
          { messages: { some: { authorType: "ai", isInternal: false } } },
          { messages: { none: { authorType: "staff", isInternal: false } } },
          { handoffs: { none: {} } },
        ],
      },
    }),
  }));
}

/** Cents of a run, rounded up: a run that cost anything shows at least a cent. */
const centsOf = (micros: bigint) => (micros + MICROS_PER_CENT - BigInt(1)) / MICROS_PER_CENT;

/**
 * `aiRuns`: newest first, by conversation, agent and period of creation; runs of the test chat have no conversation.
 * Cost: one transaction of a page read with its tool calls and passages, one count, one read of the titles of the passages,
 * and the reads of the conversations of the page when the person may read conversations.
 */
export function readAiRuns(context: RequestContext, args: Record<string, unknown>) {
  const first = pageSize(args.first);
  const after = pageCursor(args.after);
  const conversationId = filterId(args.conversationId, "conversation");
  const agentId = filterId(args.agentId, "agent");
  const period = periodOf(args.period);
  const where: Prisma.AiRunWhereInput = {
    AND: [
      conversationId ? { conversationId } : {},
      agentId ? { aiAgentId: agentId } : {},
      period ? { createdAt: { gte: period.from, lt: period.to } } : {},
    ],
  };
  return withTenant(context.tenantId, async (tx) => {
    const rows = await tx.aiRun.findMany({
      where,
      include: { agent: true, toolCalls: { orderBy: { position: "asc" } }, citations: { orderBy: [{ toolCallPosition: "asc" }, { id: "asc" }] } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: first + 1,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    });
    const page = rows.slice(0, first);
    const chunkIds = [...new Set(page.flatMap((row) => row.citations.flatMap((citation) => (citation.chunkId ? [citation.chunkId] : []))))];
    const chunks = chunkIds.length > 0 ? await tx.knowledgeChunk.findMany({ where: { id: { in: chunkIds } }, select: { id: true, versionRow: { select: { document: { select: { title: true } } } } } }) : [];
    const titles = new Map(chunks.map((chunk) => [chunk.id, chunk.versionRow.document.title]));
    const conversations = context.can("conversation.read")
      ? await conversationsByIds(tx, context, page.flatMap((row) => (row.conversationId ? [row.conversationId] : [])))
      : new Map();
    const nodes = page.map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      // A run is never changed.
      updatedAt: row.createdAt,
      version: 1,
      conversation: row.conversationId ? (conversations.get(row.conversationId) ?? null) : null,
      agent: agentOf(row.agent),
      model: row.model,
      promptVersion: row.promptVersion,
      confidence: row.confidence == null ? null : Number(row.confidence),
      outcome: row.outcome,
      cost: { amount: centsOf(row.costMicros), currency: "USD" },
      latencyMs: row.latencyMs,
      citations: row.citations.map((citation) => ({
        // A passage of a document that was deleted keeps its text; its title is gone with the document.
        documentTitle: (citation.chunkId && titles.get(citation.chunkId)) || "",
        excerpt: citation.excerpt,
        score: citation.score == null ? 0 : Number(citation.score),
      })),
      toolCalls: row.toolCalls.map((call) => ({ id: call.id, tool: call.tool, arguments: call.arguments, result: call.result })),
    }));
    return { nodes, pageInfo: { hasNextPage: rows.length > first, endCursor: page.at(-1)?.id ?? null }, totalCount: await tx.aiRun.count({ where }) };
  });
}
