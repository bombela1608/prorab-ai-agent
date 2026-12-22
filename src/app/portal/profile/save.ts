import { isUuid, newId } from "@/platform/ids";
import { OperationError } from "@/platform/pages";
import { hasMessage } from "@/ui/messages";
import { PROFILE_PATH } from "../paths";
import { ADDRESS_PARAM, FIELD_PARAM, FORM_PARAM, KEY_FIELD, REFUSED_PARAM, SAVED_PARAM, type ProfileForm } from "./form";

// The answers of the forms of the profile page: plain HTML forms, so saving works without JavaScript. Each one leads back
// to the page with 303.

/** "See other": the browser opens the page with GET after the form was sent. */
const SEE_OTHER = 303;

/** The reason of a refusal that the page shows: one of portal.profile.refused in the message files. */
export function refusalKey(error: { code: string; reason: string | null }): string {
  if (error.reason && hasMessage(`portal.profile.refused.${error.reason}`)) return error.reason;
  return hasMessage(`portal.profile.refused.${error.code}`) ? error.code : "other";
}

/** The key of the change: from the form, so the same form sent twice saves once, or a new one. */
export function changeKey(form: FormData): string {
  const key = String(form.get(KEY_FIELD) ?? "");
  return isUuid(key) ? key : newId();
}

/**
 * Runs a change and leads back to the profile: `saved=<form>`, or the form, the reason and the field that was refused.
 * `address` names the address form of a refusal, so the page opens that one.
 */
export async function saveAndReturn(
  form: ProfileForm,
  address: string | null,
  run: () => Promise<{ code: string; reason: string | null; field: string[] | null }[]>,
): Promise<Response> {
  let errors: { code: string; reason: string | null; field: string[] | null }[];
  try {
    errors = await run();
  } catch (error) {
    if (!(error instanceof OperationError && error.code === "RATE_LIMITED")) throw error;
    errors = [{ code: error.code, reason: null, field: null }];
  }
  const query = new URLSearchParams();
  if (errors[0]) {
    query.set(FORM_PARAM, form);
    query.set(REFUSED_PARAM, refusalKey(errors[0]));
    const field = errors[0].field?.at(-1);
    if (field) query.set(FIELD_PARAM, field);
    if (address) query.set(ADDRESS_PARAM, address);
  } else {
    query.set(SAVED_PARAM, form);
  }
  return new Response(null, { status: SEE_OTHER, headers: { Location: `${PROFILE_PATH}?${query}#${form === "details" ? "details" : `address-${address}`}` } });
}
