import { hasMessage } from "@/ui/messages";
import { isUuid, newId } from "@/platform/ids";
import { OperationError } from "@/platform/pages";
import { FORM_PARAM, KEY_FIELD, quotePath, REFUSED_PARAM, type AnswerForm } from "./paths";

// The answers of the forms of a quote page: plain HTML forms, so accepting works without JavaScript (PILOT-F4, done
// when 3). Each answer leads back to the page with 303, which then shows the quote in its new state, or the reason why
// the answer was refused.

/** "See other": the browser opens the page with GET after the form was sent. */
const SEE_OTHER = 303;

/** The reason of a refusal that the page shows: one of portal.refused in the message files. */
export function refusalKey(error: { code: string; reason: string | null }): string {
  if (error.reason && hasMessage(`portal.refused.${error.reason}`)) return error.reason;
  if (error.code === "INVALID_TRANSITION") return "answered";
  return hasMessage(`portal.refused.${error.code}`) ? error.code : "other";
}

/** The key of the answer: from the form, so the same form sent twice is one answer, or a new one. */
export function answerKey(form: FormData): string {
  const key = String(form.get(KEY_FIELD) ?? "");
  return isUuid(key) ? key : newId();
}

/**
 * Runs an answer and leads back to the page of the quote. A refused answer, and a page loaded too often, name the
 * reason in the address. The token stays in the path, which sends no Referer (LINK_REFERRER_POLICY).
 */
export async function answerAndReturn(token: string, form: AnswerForm, run: () => Promise<{ code: string; reason: string | null }[]>): Promise<Response> {
  let errors: { code: string; reason: string | null }[];
  try {
    errors = await run();
  } catch (error) {
    if (!(error instanceof OperationError && error.code === "RATE_LIMITED")) throw error;
    errors = [{ code: error.code, reason: null }];
  }
  const query = errors[0] ? `?${new URLSearchParams({ [FORM_PARAM]: form, [REFUSED_PARAM]: refusalKey(errors[0]) })}#${form}` : "";
  return new Response(null, { status: SEE_OTHER, headers: { Location: `${quotePath(token)}${query}` } });
}
