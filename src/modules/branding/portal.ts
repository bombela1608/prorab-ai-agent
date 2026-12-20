import { readContact } from "@/modules/company/contact";
import type { RequestContext } from "@/platform/context";
import { withTenant } from "@/platform/tenancy";
import { readBranding } from "./queries";

// The company as its portal shows it to customers (`company` in docs/api/graphql/portal.graphql, PILOT-B4).

/**
 * The name, logo, main color and contact of the company of the portal, with its language and time zone. Cost: the reads
 * of readBranding, one of the company and one of its contact setting; a download link of the logo when it is asked for.
 */
export async function portalCompany(context: RequestContext) {
  const branding = await readBranding(context);
  const { tenant, contact } = await withTenant(context.tenantId, async (tx) => ({
    tenant: await tx.tenant.findUniqueOrThrow({ where: { id: context.tenantId }, select: { locale: true, timeZone: true } }),
    contact: await readContact(tx),
  }));
  return {
    displayName: branding.displayName,
    logoUrl: branding.logo ? (branding.logo as { downloadUrl: Promise<string | null> }).downloadUrl : null,
    primaryColor: branding.primaryColor,
    phone: contact.phone || null,
    locale: tenant.locale,
    timeZone: tenant.timeZone,
  };
}
