import type { Prisma } from "@/generated/prisma/client";
import type { CommandScope } from "@/platform/commands";
import { newId } from "@/platform/ids";
import { lockCurrency } from "@/platform/tenancy";
import { created, LEAD } from "@/platform/transitions";

/** What the maker of a lead decides. The stage, status, currency and times are those of every new lead. */
export type NewLead = Omit<Prisma.LeadUncheckedCreateInput, "id" | "tenantId" | "stageId" | "status" | "currency" | "createdAt" | "updatedAt" | "version">;

/**
 * Makes a lead in the first stage of the default pipeline, in the currency of the company, with its first history. The
 * one place for a new lead: `saveLead` and a lead from a chat use it (#105). Returns its id.
 */
export async function createLead(scope: CommandScope, lead: NewLead): Promise<string> {
  const { tx, tenantId, now } = scope;
  const first = await tx.pipelineStage.findFirst({ where: { pipeline: { isDefault: true } }, orderBy: { position: "asc" }, select: { id: true } });
  if (!first) throw new Error("The company has no default pipeline.");
  // Held for share until the end, so a currency change waits for this lead and this lead for it (#114).
  await lockCurrency(tx, tenantId);
  const { currency } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } });
  const id = newId();
  await tx.lead.create({ data: { ...lead, id, tenantId, stageId: first.id, status: LEAD.initial, currency, createdAt: now, updatedAt: now, lastActivityAt: now } });
  await created(scope, { workflow: LEAD, id });
  return id;
}
