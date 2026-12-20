import { z } from "zod";
import { defineCommand, ok, refused, refusedWith, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { agentChanges, ALWAYS, CUSTOMER_AUDIENCE, DEFAULT_AGENT_NAME } from "./rules";

// Commands of the AI agent: PILOT-B3 in docs/milestones/pilot/backend.md. Each returns the id of its record; the
// resolver reads the record after the change.

const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const notFound: UserError = { code: "NOT_FOUND", message: "No assistant has this id.", field: ["id"] };

/** What a new company gets: one agent for its customers, switched off, answering always once it is on. */
export async function setUpAi(scope: CommandScope, company: { currency: string }): Promise<void> {
  const { tx, tenantId, now } = scope;
  await tx.aiAgent.create({
    data: { id: newId(), tenantId, name: DEFAULT_AGENT_NAME, audience: CUSTOMER_AUDIENCE, operatingHours: ALWAYS, currency: company.currency, createdAt: now, updatedAt: now },
  });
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
