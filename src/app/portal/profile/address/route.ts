import { PortalAddressSaveDocument } from "@/generated/graphql/portal";
import { runPortalOperation } from "@/platform/pages/portal";
import { ADDRESS_COUNTRY, FIELDS, NEW_ADDRESS } from "../form";
import { changeKey, saveAndReturn } from "../save";

/** Adds an address of the signed-in customer, or changes one of theirs, from a form of the profile page. */
export async function POST(request: Request) {
  const form = await request.formData();
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const id = text(FIELDS.id) || null;
  return saveAndReturn("address", id ?? NEW_ADDRESS, async () => {
    const input = {
      id,
      label: text(FIELDS.label) || null,
      accessNotes: text(FIELDS.accessNotes) || null,
      address: {
        line1: text(FIELDS.line1),
        line2: text(FIELDS.line2) || null,
        city: text(FIELDS.city),
        region: text(FIELDS.region),
        postalCode: text(FIELDS.postalCode),
        country: ADDRESS_COUNTRY,
      },
    };
    const result = await runPortalOperation(PortalAddressSaveDocument, { input }, { idempotencyKey: changeKey(form) });
    return result.addressSave.errors;
  });
}
