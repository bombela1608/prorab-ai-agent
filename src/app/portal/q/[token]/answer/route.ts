import { PortalQuoteAcceptDocument, PortalQuoteDeclineDocument } from "@/generated/graphql/portal";
import { runPortalOperation } from "@/platform/pages";
import { ANSWERS, OTHER_ERROR, quoteLinkPath } from "../paths";

// The answers of the customer on the quote page (PILOT-F4.5), from plain forms, so they work without JavaScript. Then
// the page opens again and shows the quote as it is now, or why the answer was refused.
//
// No check of the Origin: link pages send no Referer (LINK_REFERRER_POLICY), so a browser sends `Origin: null` with
// their forms, and the token is what allows the answer. Whoever has it can answer through the portal endpoint too.

/** "See other": the browser opens the page of the quote with GET after the answer. */
const SEE_OTHER = 303;

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

/** Accepts the quote of the link with the typed name, or declines it with the reason if one was written. Cost: `PortalQuoteAccept` or `PortalQuoteDecline`. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const form = await request.formData();
  const idempotencyKey = text(form, "key") || undefined;
  const errors =
    text(form, "answer") === ANSWERS.accept
      ? (await runPortalOperation(PortalQuoteAcceptDocument, { token, signedName: text(form, "signedName") }, { idempotencyKey })).quoteAcceptByToken.errors
      : (await runPortalOperation(PortalQuoteDeclineDocument, { token, reason: text(form, "reason").trim() || null }, { idempotencyKey })).quoteDeclineByToken.errors;
  const location = quoteLinkPath(token, errors.length > 0 ? (errors[0].reason ?? OTHER_ERROR) : null);
  return new Response(null, { status: SEE_OTHER, headers: { Location: location } });
}
