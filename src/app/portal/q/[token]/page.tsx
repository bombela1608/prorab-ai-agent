import type { Metadata } from "next";
import { PortalQuotePageDocument } from "@/generated/graphql/portal";
import { newId } from "@/platform/ids";
import { runPortalOperation } from "@/platform/pages";
import { hasMessage, t, type MessageKey } from "@/ui/messages";
import { PortalShell } from "@/ui/portal-shell";
import { ERROR_PARAM, OTHER_ERROR } from "./paths";
import { CallCompany, QuoteDocument } from "./quote-document";

// The page has the token of the link in its address: search engines keep none of it.
export const metadata: Metadata = { title: t("portal.quote.title"), robots: { index: false, follow: false } };

/** The text of the reason an answer was refused, from the address after the answer; an unknown reason gets the general text. */
function errorText(reason: string | string[] | undefined): string | null {
  if (typeof reason !== "string" || !reason) return null;
  const key = `portal.quote.errors.${reason}`;
  return t(hasMessage(key) ? (key as MessageKey) : `portal.quote.errors.${OTHER_ERROR}`);
}

/**
 * The quote of a link at {slug}.<platform>/q/<token> (PILOT-F4.5). src/proxy.ts sends the path here on a company host
 * only. It opens without sign-in, in the look of the company, and works without JavaScript: the answers are plain forms.
 * An unknown company is "not found"; a link that opens no quote, also one that has ended, says so with the phone of the
 * company. Cost: `PortalQuotePage`, which stores the first opening of a sent quote.
 */
export default async function PortalQuotePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { token } = await params;
  const error = errorText((await searchParams)[ERROR_PARAM]);
  const { company, quoteByToken: quote } = await runPortalOperation(PortalQuotePageDocument, { token });
  return (
    <PortalShell company={company}>
      {quote ? (
        <QuoteDocument company={company} quote={quote} token={token} error={error} keys={{ accept: newId(), decline: newId() }} />
      ) : (
        <section className="flex flex-col gap-3">
          <h1 className="text-2xl font-bold tracking-heading">{t("portal.quote.notFoundTitle")}</h1>
          <p>{t("portal.quote.notFound", { company: company.displayName })}</p>
          <CallCompany company={company} />
        </section>
      )}
    </PortalShell>
  );
}
