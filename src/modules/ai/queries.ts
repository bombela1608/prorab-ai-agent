import type { AiAgent } from "@/generated/prisma/client";
import type { RequestContext } from "@/platform/context";
import { isUuid } from "@/platform/ids";
import { withTenant } from "@/platform/tenancy";
import { aiOff } from "./availability";
import { ensureAgent } from "./commands";

// Reads of the AI agent for docs/api/graphql/staff/02-pilot.graphql (PILOT-B3).

/** An agent in the shape of the schema. */
export function agentOf(row: AiAgent) {
  return {
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
    name: row.name,
    audience: row.audience.toUpperCase(),
    enabled: row.enabled,
    tone: row.tone,
    operatingHours: row.operatingHours,
    instructions: row.instructions,
    allowedTools: row.allowedTools,
    handoffThreshold: Number(row.handoffThreshold),
    dailyCostLimit: row.dailyCostLimit == null ? null : { amount: row.dailyCostLimit, currency: row.currency },
  };
}

/** The agents of the company, oldest first. In the pilot a company has one, for its customers, made if it is missing. */
/** Does AI answer customers of the company now? The same check as the guard of Return to AI. Cost: that of `aiOff`. */
export function aiAnswersNow(context: RequestContext): Promise<boolean> {
  return withTenant(context.tenantId, async (tx) => (await aiOff(tx, context.tenantId, new Date())) === null);
}

export function readAgents(context: RequestContext) {
  return withTenant(context.tenantId, async (tx) => {
    await ensureAgent(tx, context.tenantId, new Date());
    return (await tx.aiAgent.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map(agentOf);
  });
}

/** One agent by id, or null. */
export async function agentById(context: RequestContext, id: string) {
  if (!isUuid(id)) return null;
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.aiAgent.findUnique({ where: { id } });
    return row ? agentOf(row) : null;
  });
}
