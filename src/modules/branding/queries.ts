import { fileOf } from "@/modules/files";
import type { RequestContext } from "@/platform/context";
import { withTenant } from "@/platform/tenancy";
import { PRIMARY_COLOR_KEY } from "./rules";

// The look of a company for docs/api/graphql/staff/02-pilot.graphql (PILOT-B4).

/** The look of the company. Without a saved one: its legal name, no logo and the default color. */
export function readBranding(context: RequestContext) {
  return withTenant(context.tenantId, async (tx) => {
    const row = await tx.tenantBranding.findUnique({ where: { tenantId: context.tenantId }, include: { logo: true } });
    if (!row) {
      const { legalName } = await tx.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { legalName: true } });
      return { displayName: legalName, logo: null, primaryColor: null, emailSender: null };
    }
    const colors = (row.colors ?? {}) as Record<string, unknown>;
    const primary = colors[PRIMARY_COLOR_KEY];
    return {
      displayName: row.displayName,
      logo: row.logo && !row.logo.deletedAt ? fileOf(row.logo, context) : null,
      primaryColor: typeof primary === "string" ? primary : null,
      emailSender: row.emailSender,
    };
  });
}
