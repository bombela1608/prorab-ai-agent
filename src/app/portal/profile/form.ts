// The names of the forms of the profile page and of their fields, without server code, so the page and its routes share
// them. Saving leads back to the page with what happened in the address.

/** The forms of the page: the details, and one address (new, or the id of a saved one). */
export const PROFILE_FORMS = ["details", "address"] as const;
export type ProfileForm = (typeof PROFILE_FORMS)[number];

/** The names of the query of the address after saving. */
export const SAVED_PARAM = "saved";
export const REFUSED_PARAM = "refused";
export const FORM_PARAM = "form";
/** The field of a refusal, so the page marks it. */
export const FIELD_PARAM = "field";
/** The id of the address of a refused form: `new` for the form of a new address. */
export const ADDRESS_PARAM = "address";
export const NEW_ADDRESS = "new";

/** The hidden field with the key of a change, so a second click saves once (Idempotency-Key). */
export const KEY_FIELD = "key";
export const FIELDS = {
  displayName: "displayName",
  phone: "phone",
  locale: "locale",
  id: "id",
  label: "label",
  line1: "line1",
  line2: "line2",
  city: "city",
  region: "region",
  postalCode: "postalCode",
  accessNotes: "accessNotes",
} as const;

/** The country of every address that the form saves: the portal is for companies in the United States in the pilot. */
export const ADDRESS_COUNTRY = "US";
