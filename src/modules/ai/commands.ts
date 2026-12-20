import { z } from "zod";
import { defineCommand, ok, refused, refusedWith, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import { agentChanges, ALWAYS, CUSTOMER_AUDIENCE, DEFAULT_AGENT_NAME } from "./rules";

// Commands of the AI agent: PILOT-B3 in docs/milestones/pilot/backend.md. Each returns the id of its record; the
// resolver reads the record after the change.

const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const notFound: UserError = { code: "NOT_FOUND", message: "No assistant has this id.", field: ["id"] };

/**
 * Makes the agent of the company if it has none: one for its customers, switched off, answering always once it is on.
 * A company made by code before PILOT-B3, during a release, gets it here on the first read. Two first reads at once make
 * one agent: the second insert meets the unique name and is skipped.
 */
export async function ensureAgent(tx: Transaction, tenantId: string, now: Date): Promise<void> {
  if ((await tx.aiAgent.count()) > 0) return;
  const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } });
  await tx.aiAgent.createMany({
    data: [{ id: newId(), tenantId, name: DEFAULT_AGENT_NAME, audience: CUSTOMER_AUDIENCE, operatingHours: ALWAYS, currency, createdAt: now, updatedAt: now }],
    skipDuplicates: true,
  });
}

/** What a new company gets: its agent, switched off. */
export async function setUpAi(scope: CommandScope): Promise<void> {
  await ensureAgent(scope.tx, scope.tenantId, scope.now);
}

/**
 * Changes the name, tone, hours, instructions, or whether the agent is on. An absent field stays as it is; empty
 * instructions are removed. Cost: one read and one update of the agent.
 */
export const saveAiAgent = defineCommand({
  name: "ai.agent.save",
  permission: "ai.manage",
  input: z.object({
    id: z.uuid(),
    input: z.object({
      name: z.string().nullish(),
      enabled: z.boolean().nullish(),
      tone: z.string().nullish(),
      operatingHours: z.unknown().optional(),
      instructions: z.string().nullish(),
    }),
    version: z.number().int().nullish(),
  }),
  async run({ tx, now }, { id, input, version: seen }) {
    const current = await tx.aiAgent.findUnique({ where: { id } });
    if (!current) return refused(notFound);
    if (seen != null && seen !== current.version) {
      return refusedWith(current, { code: "CONFLICT", reason: "version_old", message: "The assistant was changed in the meantime." });
    }

    const result = agentChanges(input);
    if (!result.ok) return refused(...result.errors.map(({ field, reason, message }) => invalid(["input", field], message, reason)));

    await tx.aiAgent.update({ where: { id }, data: { ...result.changes, updatedAt: now, version: { increment: 1 } } });
    return ok({ id });
  },
});
