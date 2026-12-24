import type { GraphQLFieldResolver } from "graphql";
import { COLOR, CONTROL_CHARACTERS, DISPLAY_NAME_MAX, EMAIL_SIGN, isLogoType, LOGO_MAX_BYTES, PRIMARY_COLOR_KEY } from "@/modules/branding/rules";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { claimMockUpload } from "./files";
import type { Store } from "./store";

// The mock of the look of a company (PILOT-B4, branding part of #418), for the page of #423. It keeps the rules the page
// shows: the name is needed, the logo is an uploaded PNG or JPEG file of at most 1 MB whose first bytes match, and the
// color is # and six hex digits. A company without a saved look shows its legal name.

type Args = Record<string, unknown>;
type Resolver = GraphQLFieldResolver<unknown, GraphQLContext, Args>;

export interface BrandingDeps {
  storeOf: (tenantId: string) => Store;
  legalNameOf: (tenantId: string) => string;
}

interface SavedBranding {
  displayName: string;
  logoFileId: string | null;
  colors: Record<string, string>;
}

/** The saved look of a company, kept with its other mock data so resetMock forgets it. */
export const savedBrandingOf = (store: Store): SavedBranding | null => savedOf(store).value;

const savedOf = (store: Store) => store.singleton("branding:saved", () => ({ value: null as SavedBranding | null })) as { value: SavedBranding | null };

const error = (code: string, reason: string | null, message: string, field: string[] | null = null) => ({ __typename: "UserError", code, reason, message, field, details: null });

export function brandingResolvers({ storeOf, legalNameOf }: BrandingDeps): { Query: Record<string, Resolver>; Mutation: Record<string, Resolver> } {
  function read(tenantId: string) {
    const row = savedOf(storeOf(tenantId)).value;
    if (!row) return { displayName: legalNameOf(tenantId), logo: null, primaryColor: null, emailSender: null };
    const logo = row.logoFileId ? storeOf(tenantId).get("File", row.logoFileId) ?? null : null;
    return { displayName: row.displayName, logo, primaryColor: row.colors[PRIMARY_COLOR_KEY] ?? null, emailSender: null };
  }

  return {
    Query: {
      branding: (_parent, _args, context) => read(allowed(context, "tenant.read").tenantId),
    },
    Mutation: {
      brandingSave: (_parent, args, context) => {
        const { tenantId } = allowed(context, "tenant.manage");
        const input = args.input as { displayName: string; logoFileId?: string | null; primaryColor?: string | null };
        const errors = [];
        const displayName = input.displayName.trim();
        if (!displayName) errors.push(error("VALIDATION", "required", "Enter the name.", ["input", "displayName"]));
        else if (displayName.length > DISPLAY_NAME_MAX) errors.push(error("VALIDATION", "too_long", "The name is too long.", ["input", "displayName"]));
        else if (CONTROL_CHARACTERS.test(displayName)) errors.push(error("VALIDATION", "control_characters", "The name cannot have line breaks or other control characters.", ["input", "displayName"]));
        else if (displayName.includes(EMAIL_SIGN)) errors.push(error("VALIDATION", "email_sign", "The name cannot have @: it would look like an email address.", ["input", "displayName"]));
        const color = input.primaryColor?.trim() || null;
        if (color && !COLOR.test(color)) errors.push(error("VALIDATION", "invalid", "Write the color as # and six digits or letters A to F, such as #1F6FEB.", ["input", "primaryColor"]));
        const current = savedOf(storeOf(tenantId)).value;
        const logoId = input.logoFileId || null;
        if (logoId && logoId !== current?.logoFileId) {
          const record = storeOf(tenantId).get("File", logoId);
          const mimeType = String(record?.mimeType ?? "");
          if (!record || record.scanState !== "PENDING") errors.push(error("VALIDATION", "invalid", "No file has this id.", ["input", "logoFileId"]));
          else if (!isLogoType(mimeType)) errors.push(error("VALIDATION", "wrong_type", "The logo must be a PNG or JPEG file.", ["input", "logoFileId"]));
          else if (Number(record.size) > LOGO_MAX_BYTES) errors.push(error("VALIDATION", "too_large", "The logo can be at most 1 MB.", ["input", "logoFileId"]));
          else if (errors.length === 0) {
            // As checkPendingFile on the server: the content must be there, of the declared size and with matching first bytes.
            const claimed = claimMockUpload(storeOf(tenantId), context.request, logoId, mimeType);
            if (claimed === "not_ready" || claimed === "missing") errors.push(error("GUARD_FAILED", "file_not_ready", "The file is not uploaded.", ["input", "logoFileId"]));
            if (claimed === "not_matching") errors.push(error("VALIDATION", "not_matching", "The file is not a PNG or JPEG image.", ["input", "logoFileId"]));
          }
        }
        if (errors.length > 0) return { branding: read(tenantId), errors };
        const colors: Record<string, string> = color ? { [PRIMARY_COLOR_KEY]: color.toUpperCase() } : {};
        savedOf(storeOf(tenantId)).value = { displayName, logoFileId: logoId, colors };
        return { branding: read(tenantId), errors: [] };
      },
    },
  };
}
