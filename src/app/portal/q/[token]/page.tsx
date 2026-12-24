import type { Metadata } from "next";
import { DECLINE_REASON_MAX, SIGNED_NAME_MAX } from "@/modules/quotes/portal";
import { newId } from "@/platform/ids";
import { hasMessage, t } from "@/ui/messages";
import { PortalShell } from "@/ui/portal-shell";
import { loadQuotePage } from "./load";
import { ANSWER_FORMS, FORM_PARAM, REFUSED_PARAM, type AnswerForm } from "./paths";
import { QuoteView } from "./quote-view";

// The page of a quote link on the host of its company, `/q/<token>` (PILOT-F4.5). src/proxy.ts sends it here. It works
// without JavaScript: the answers are plain forms (./accept, ./decline) that lead back here.

type Props = { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Customers open it from a message; search engines must not list it. The token stays out of the Referer of links. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const { company, quoteByToken } = await loadQuotePage(token);
  return {
    title: quoteByToken ? t("portal.quote.pageTitle", { number: quoteByToken.number, company: company.displayName }) : company.displayName,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

/** The refused answer named in the address, if its form and reason are known. */
function refusedOf(query: Record<string, string | string[] | undefined>): { form: AnswerForm; reason: string } | null {
  const form = query[FORM_PARAM];
  const reason = query[REFUSED_PARAM];
  if (typeof form !== "string" || typeof reason !== "string" || !(ANSWER_FORMS as readonly string[]).includes(form)) return null;
  return { form: form as AnswerForm, reason: hasMessage(`portal.refused.${reason}`) ? reason : "other" };
}

/** Cost: one portal operation (company and quote), counted by the public limit of the portal. */
export default async function QuotePage({ params, searchParams }: Props) {
  const { token } = await params;
  const { company, quoteByToken } = await loadQuotePage(token);
  return (
    <PortalShell company={company}>
      {quoteByToken ? (
        <QuoteView
          company={company}
          quote={quoteByToken}
          token={token}
          refused={refusedOf(await searchParams)}
          answerKey={newId()}
          limits={{ name: SIGNED_NAME_MAX, reason: DECLINE_REASON_MAX }}
        />
      ) : (
        <section className="flex flex-col gap-2">
          <h1 className="font-heading text-2xl font-semibold">{t("portal.quote.notOpen")}</h1>
          <p>{t("portal.quote.notOpenText", { company: company.displayName })}</p>
        </section>
      )}
    </PortalShell>
  );
}
