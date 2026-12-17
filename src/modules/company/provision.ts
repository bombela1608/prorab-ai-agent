import type { CommandScope } from "@/platform/commands";
import type { Actor } from "@/platform/context";
import { newId } from "@/platform/ids";
import { asSystem, withTenant, type ScopeOptions } from "@/platform/tenancy";
import { created, mustTransition, TENANT } from "@/platform/transitions";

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
}

/** Who creates a company before anyone is a member of it. */
const PROVISIONING_ACTOR: Actor = { type: "system", id: null };

/**
 * Creates an active company with its history. MVP-B3 calls it for a new workspace; the example data and tests use it too.
 * Cost: one system transaction and one company transaction.
 */
export async function provisionCompany(company: NewCompany, options: ScopeOptions = {}): Promise<{ id: string; slug: string }> {
  const id = company.id ?? newId();
  const now = new Date();
  await asSystem((tx) => tx.tenant.create({ data: { ...company, id, status: TENANT.initial } }), options);
  await withTenant(
    id,
    async (tx) => {
      const scope: CommandScope = { tx, tenantId: id, actor: PROVISIONING_ACTOR, requestId: newId(), now, can: () => true };
      await created(scope, { workflow: TENANT, id });
      await mustTransition(scope, { workflow: TENANT, id }, "provisioned");
    },
    options,
  );
  return { id, slug: company.slug };
}
