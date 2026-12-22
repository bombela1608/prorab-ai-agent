import { PortalQuoteAcceptDocument } from "@/generated/graphql/portal";
import { runPortalOperation } from "@/platform/pages/portal";
import { answerAndReturn, answerKey } from "../answer";
import { SIGNED_NAME_FIELD } from "../paths";

/** Accepts the quote of the link with the typed name, from the form of the page (src/proxy.ts sends /q/<token>/accept here). */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const form = await request.formData();
  return answerAndReturn(token, "accept", async () => {
    const signedName = String(form.get(SIGNED_NAME_FIELD) ?? "");
    const result = await runPortalOperation(PortalQuoteAcceptDocument, { token, signedName }, { idempotencyKey: answerKey(form) });
    return result.quoteAcceptByToken.errors;
  });
}
