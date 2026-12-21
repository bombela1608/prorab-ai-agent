import type { Transaction } from "@/platform/db";
import { oneLine } from "@/platform/email";
import { fileStore } from "@/platform/files";
import { isLogoType, type LogoType } from "./rules";

// The look of a company on what its customers get: the PDFs and emails of quotes and invoices (#418). The worker reads it
// when it makes a PDF, so a PDF made before a change keeps the old look.

export interface DocumentBranding {
  /**
   * The display name, or the legal name of a company without a saved look, on one line: a legal name from before the
   * rule of display names could carry a line break, and the name goes into email headers and PDFs.
   */
  name: string;
  legalName: string;
  /** The logo as bytes, only when it is a checked PNG or JPEG file that is not deleted. */
  logo: { content: Uint8Array; mimeType: LogoType } | null;
}

/** The name and logo of the company in its transaction. Cost: two reads, and a read of the logo from the file store. */
export async function documentBranding(tx: Transaction, tenantId: string): Promise<DocumentBranding> {
  const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { legalName: true } });
  const row = await tx.tenantBranding.findUnique({ where: { tenantId }, include: { logo: true } });
  const logo = row?.logo;
  const usable = logo && !logo.deletedAt && logo.scanState === "clean" && isLogoType(logo.mimeType);
  return {
    name: oneLine(row?.displayName || tenant.legalName),
    legalName: oneLine(tenant.legalName),
    logo: usable ? { content: await fileStore().read(logo.storageKey), mimeType: logo.mimeType as LogoType } : null,
  };
}
