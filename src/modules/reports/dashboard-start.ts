import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { defineCommand, ok, refused } from "@/platform/commands";
import type { RequestContext } from "@/platform/context";
import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { GETTING_STARTED_STEPS, type GettingStartedKey } from "./rules";

// `gettingStarted` of PILOT-F7.D19 (#529): the card at the top of the dashboard of a company that has not finished.
// Each step is done once its record exists, counted in one transaction. Hide is stored per member, see HIDDEN_FOR.

/**
 * The members who hid the card, as a list of membership ids in one setting of the company. It is not a key of
 * SETTINGS, so `settings` does not show it and `tenantSettingSet` refuses it: only `gettingStartedHide` writes it, with
 * the member of the session (decided by team in owner's absence, #529).
 */
export const HIDDEN_FOR = "dashboard.gettingStarted.hiddenFor";

const hiddenList = z.array(z.string());

/** The member of the session, or null for the system and tests of commands without one. */
const memberOf = (context: RequestContext) => context.access?.membershipId ?? null;

/**
 * Which steps are done: a location with an address; a service with a price; a member besides the owners who is not
 * removed, invitations included; a lead or a customer; the chat widget switched on or an AI knowledge document; an
 * invoice, drafts included.
 * Cost: one transaction with seven reads.
 */
async function doneSteps(tx: Transaction): Promise<Record<GettingStartedKey, boolean>> {
  const some = (count: number) => count > 0;
  return {
    COMPANY: some(await tx.location.count({ where: { archivedAt: null, NOT: { address: { equals: Prisma.AnyNull } } } })),
    SERVICE: some(await tx.catalogItem.count({ where: { kind: "service", archivedAt: null, prices: { some: {} } } })),
    TEAM: some(await tx.membership.count({ where: { isOwner: false, status: { not: "removed" } } })),
    CUSTOMER: some(await tx.lead.count()) || some(await tx.customer.count()),
    CHAT: some(await tx.channelAccount.count({ where: { kind: "web", active: true } })) || some(await tx.knowledgeDocument.count({ where: { archivedAt: null } })),
    INVOICE: some(await tx.invoice.count()),
  };
}

async function hiddenFor(tx: Transaction): Promise<string[]> {
  const row = await tx.tenantSetting.findFirst({ where: { key: HIDDEN_FOR }, select: { value: true } });
  const parsed = hiddenList.safeParse(row?.value);
  return parsed.success ? parsed.data : [];
}

async function readIn(tx: Transaction, context: RequestContext) {
  const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { slug: true } });
  const done = await doneSteps(tx);
  const member = memberOf(context);
  return {
    steps: GETTING_STARTED_STEPS.map((step) => ({ key: step.key, done: done[step.key], url: `/t/${tenant.slug}${step.path}` })),
    hidden: member !== null && (await hiddenFor(tx)).includes(member),
  };
}

/** The card Getting started for owner and admin. */
export async function readGettingStarted(context: RequestContext) {
  scopeFilter(context, "tenant.manage");
  return withTenant(context.tenantId, (tx) => readIn(tx, context));
}

/** Hides the card for the member of the session only. Hiding it again changes nothing. */
export const hideGettingStarted = defineCommand({
  name: "dashboard.gettingStarted.hide",
  permission: "tenant.manage",
  input: z.object({}),
  async run(scope) {
    const member = memberOf(scope);
    if (!member) return refused({ code: "FORBIDDEN", message: "Only a member can hide the card." });
    const { tx, tenantId, now } = scope;
    // One statement, so two members hiding at once both stay in the list.
    await tx.$executeRaw`
      insert into tenant_setting (id, tenant_id, key, value, created_at, updated_at)
      values (${newId()}::uuid, ${tenantId}::uuid, ${HIDDEN_FOR}, jsonb_build_array(${member}::text), ${now}, ${now})
      on conflict (tenant_id, key) do update
      set value = case when tenant_setting.value @> jsonb_build_array(${member}::text) then tenant_setting.value
                       else tenant_setting.value || jsonb_build_array(${member}::text) end,
          updated_at = ${now},
          version = tenant_setting.version + 1`;
    return ok(await readIn(tx, scope));
  },
});
