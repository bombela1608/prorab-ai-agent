import { PortalQuoteDeclineDocument } from "@/generated/graphql/portal";
import { runPortalOperation } from "@/platform/pages/portal";
import { answerAndReturn, answerKey } from "../answer";
import { REASON_FIELD } from "../paths";

/** Declines the quote of the link, with the reason if one was given (src/proxy.ts sends /q/<token>/decline here). */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const form = await request.formData();
  return answerAndReturn(token, "decline", async () => {
    const reason = String(form.get(REASON_FIELD) ?? "").trim() || null;
    const result = await runPortalOperation(PortalQuoteDeclineDocument, { token, reason }, { idempotencyKey: answerKey(form) });
    return result.quoteDeclineByToken.errors;
  });
}
