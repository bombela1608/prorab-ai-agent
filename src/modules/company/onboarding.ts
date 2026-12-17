import { Prisma } from "@/generated/prisma/client";
import type { RequestContext } from "@/platform/context";
import { scopeFilter } from "@/platform/permissions";
import { withTenant } from "@/platform/tenancy";
import { t } from "@/ui/messages";

// `onboarding` of MVP-B6: the start steps, counted from the saved data. See "Decided" of MVP-B6.

/** Keys of the start steps, in their order, with the page of each. The start page of MVP-F3 shows them. */
const STEPS = [
  { key: "location", path: "/settings/locations" },
  { key: "services", path: "/services" },
  { key: "tax", path: "/settings/tax" },
  { key: "team", path: "/team/employees" },
] as const;

type StepKey = (typeof STEPS)[number]["key"];

/**
 * Which steps are done: an address saved for a location (with its opening hours), one service, a tax rate saved by a
 * person, and one employee or invitation besides the owner.
 * Cost: one transaction with five counts.
 */
export async function readOnboarding(context: RequestContext) {
  scopeFilter(context, "tenant.read");
  const { slug, done } = await withTenant(context.tenantId, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { slug: true } });
    // A new company has one rate of 0% from its creation; a person saving tax changes it or adds a row.
    const rates = await tx.taxRate.findMany({ select: { version: true } });
    const steps: Record<StepKey, boolean> = {
      location: (await tx.location.count({ where: { archivedAt: null, NOT: { address: { equals: Prisma.AnyNull } } } })) > 0,
      services: (await tx.catalogItem.count({ where: { kind: "service", archivedAt: null } })) > 0,
      tax: rates.length > 1 || rates.some((rate) => rate.version > 1),
      team:
        (await tx.membership.count({ where: { isOwner: false, status: { not: "removed" } } })) > 0 ||
        (await tx.employee.count({ where: { OR: [{ membershipId: null }, { membership: { isOwner: false } }] } })) > 0,
    };
    return { slug: tenant.slug, done: steps };
  });
  return STEPS.map((step) => ({ key: step.key, title: t(`start.steps.${step.key}`), done: done[step.key], url: `/t/${slug}${step.path}` }));
}
