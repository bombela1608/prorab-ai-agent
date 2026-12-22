import type { CommandScope } from "@/platform/commands";
import type { Actor } from "@/platform/context";
import { newId } from "@/platform/ids";
import type { Transaction } from "@/platform/db";
import { inNewCompany, type ScopeOptions } from "@/platform/tenancy";
import { created, mustTransition, TENANT } from "@/platform/transitions";
import { setUpCatalog } from "@/modules/catalog/commands";
import { setUpCrm } from "@/modules/crm/commands";
import { setUpAi } from "@/modules/ai/commands";

// Creating a company: the row in `provisioning`, its history, then `provisioned` to `active`.
// In the MVP a company is created in one go, so both steps follow at once. See "Phases" in docs/state-machines.md.

export interface NewCompany {
  id?: string;
  slug: string;
  legalName: string;
  industry: string;
  country: string;
  timeZone: string;
  currency: string;
  /** A copy of the demo company (PILOT-B11). */
  isDemo?: boolean;
}

/** Who creates a company before anyone is a member of it. */
const PROVISIONING_ACTOR: Actor = { type: "system", id: null };

/** Work that belongs to the creation of a company, such as its owner. It runs in the same transaction. */
export interface ProvisionSteps {
  /** As app_system, after the row of the company: global rows that name it, such as accepted terms. */
  system?: (tx: Transaction) => Promise<void>;
  /** As app_runtime inside the company, before it becomes active: roles, owner, employee, location. */
  company?: (scope: CommandScope) => Promise<void>;
}

/**
 * Creates an active company with its history, in one transaction with the given steps: if any part fails, no row
 * remains. MVP-B3 calls it for a new workspace; the example data, the demo company and tests use it too. `now` is the
 * time of its history: the demo company is made in the past.
 * Cost: one transaction.
 */
export async function provisionCompany(
  company: NewCompany,
  options: ScopeOptions & { steps?: ProvisionSteps; actor?: Actor; now?: Date } = {},
): Promise<{ id: string; slug: string }> {
  const id = company.id ?? newId();
  const { steps = {}, actor = PROVISIONING_ACTOR, now = new Date(), ...scopeOptions } = options;
  await inNewCompany(
    id,
    async (tx) => {
      await tx.tenant.create({ data: { ...company, id, status: TENANT.initial, createdAt: now, updatedAt: now } });
      await steps.system?.(tx);
    },
    async (tx) => {
      const scope: CommandScope = { tx, tenantId: id, actor, requestId: newId(), now, can: () => true };
      await created(scope, { workflow: TENANT, id });
      // What every new company has, as MVP-B6 decides: the price list "Standard", a tax rate of 0%, one pipeline and
      // the lead sources. From the pilot also the AI agent, switched off (PILOT-B3).
      await setUpCatalog(scope, company);
      await setUpCrm(scope);
      await setUpAi(scope);
      await steps.company?.(scope);
      await mustTransition(scope, { workflow: TENANT, id }, "provisioned");
    },
    scopeOptions,
  );
  return { id, slug: company.slug };
}
