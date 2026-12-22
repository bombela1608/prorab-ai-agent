import { PortalProfileSaveDocument } from "@/generated/graphql/portal";
import { runPortalOperation } from "@/platform/pages/portal";
import { FIELDS } from "../form";
import { changeKey, saveAndReturn } from "../save";

/** Saves the name, phone and language of the signed-in customer, from the form of the profile page. */
export async function POST(request: Request) {
  const form = await request.formData();
  const text = (name: string) => String(form.get(name) ?? "");
  return saveAndReturn("details", null, async () => {
    const result = await runPortalOperation(
      PortalProfileSaveDocument,
      { displayName: text(FIELDS.displayName), phone: text(FIELDS.phone).trim() || null, locale: text(FIELDS.locale) || null },
      { idempotencyKey: changeKey(form) },
    );
    return result.profileSave.errors;
  });
}
