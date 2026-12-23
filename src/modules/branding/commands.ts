import { z } from "zod";
import { checkPendingFile } from "@/modules/files/commands";
import { defineCommand, ok, refused, type CommandResult } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { isUuid, newId } from "@/platform/ids";
import { COLOR, CONTROL_CHARACTERS, DISPLAY_NAME_MAX, EMAIL_SIGN, isLogoType, LOGO_MAX_BYTES, PRIMARY_COLOR_KEY } from "./rules";

// The command of the look of a company: PILOT-B4, branding part of #418. It returns the id of the company; the resolver
// reads the look after the change.

const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const actorId = (value: string | null) => (value && isUuid(value) ? value : null);

/**
 * Saves the name, logo and main color that customers see. The input is the whole look: a logo or color left out is
 * removed, and the current logo is kept by sending its id again. A new logo is the person's own upload of a PNG or
 * JPEG file of at most 1 MB; its size and first bytes are checked before it is kept. A replaced logo is deleted by the
 * cleaning. Cost: reads of the company, its look and the file, the four requests to the file store of checkPendingFile
 * for a new logo, and one write.
 */
export const saveBranding = defineCommand({
  name: "branding.save",
  permission: "tenant.manage",
  input: z.object({ input: z.object({ displayName: z.string(), logoFileId: z.string().nullish(), primaryColor: z.string().nullish() }) }),
  async run(scope, { input }): Promise<CommandResult<{ id: string }>> {
    const { tx, tenantId, now } = scope;
    const errors: UserError[] = [];
    const displayName = input.displayName.trim();
    if (!displayName) errors.push(invalid(["input", "displayName"], "Enter the name.", "required"));
    else if (displayName.length > DISPLAY_NAME_MAX) errors.push(invalid(["input", "displayName"], "The name is too long.", "too_long"));
    else if (CONTROL_CHARACTERS.test(displayName)) errors.push(invalid(["input", "displayName"], "The name cannot have line breaks or other control characters.", "control_characters"));
    else if (displayName.includes(EMAIL_SIGN)) errors.push(invalid(["input", "displayName"], "The name cannot have @: it would look like an email address.", "email_sign"));
    const color = input.primaryColor?.trim() || null;
    if (color && !COLOR.test(color)) errors.push(invalid(["input", "primaryColor"], "Write the color as # and six digits or letters A to F, such as #1F6FEB."));

    const current = await tx.tenantBranding.findUnique({ where: { tenantId } });
    const logoId = input.logoFileId || null;
    const newLogo = logoId && logoId !== current?.logoFileId ? await tx.fileObject.findFirst({ where: { id: isUuid(logoId) ? logoId : undefined, deletedAt: null } }) : null;
    if (logoId && logoId !== current?.logoFileId) {
      // Only a file that the person uploaded and that nothing uses yet: knowing the id of another file gives nothing.
      const own = newLogo && isUuid(logoId) && newLogo.scanState === "pending" && newLogo.uploadedByType === scope.actor.type && newLogo.uploadedById === actorId(scope.actor.id);
      if (!newLogo || !own) errors.push(invalid(["input", "logoFileId"], "No file has this id."));
      else if (!isLogoType(newLogo.mimeType)) errors.push(invalid(["input", "logoFileId"], "The logo must be a PNG or JPEG file.", "wrong_type"));
      else if (newLogo.sizeBytes > BigInt(LOGO_MAX_BYTES)) errors.push(invalid(["input", "logoFileId"], "The logo can be at most 1 MB.", "too_large"));
    }
    if (errors.length > 0) return refused(...errors);

    if (newLogo) {
      const checked = await checkPendingFile(scope, newLogo, newLogo.mimeType as "image/png" | "image/jpeg");
      if (checked === "not_ready") return refused({ code: "GUARD_FAILED", reason: "file_not_ready", message: "The file is not uploaded.", field: ["input", "logoFileId"] });
      if (checked === "not_matching") return refused(invalid(["input", "logoFileId"], "The file is not a PNG or JPEG image.", "not_matching"));
      // The logo is kept as long as it is the logo.
      await tx.fileObject.update({ where: { id: newLogo.id }, data: { retentionUntil: null } });
    }
    if (current?.logoFileId && current.logoFileId !== logoId) {
      await tx.fileObject.update({ where: { id: current.logoFileId }, data: { retentionUntil: now, updatedAt: now } });
    }

    const colors: Record<string, string> = { ...((current?.colors as Record<string, string> | null) ?? {}) };
    if (color) colors[PRIMARY_COLOR_KEY] = color.toUpperCase();
    else delete colors[PRIMARY_COLOR_KEY];
    const data = { displayName, logoFileId: logoId, colors, updatedAt: now };
    if (current) await tx.tenantBranding.update({ where: { tenantId }, data: { ...data, version: { increment: 1 } } });
    else await tx.tenantBranding.create({ data: { id: newId(), tenantId, ...data, createdAt: now } });
    return ok({ id: tenantId });
  },
});
