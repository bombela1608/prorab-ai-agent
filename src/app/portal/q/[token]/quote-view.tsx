import type { ReactNode } from "react";
import { Callout } from "@/ui/callout";
import { cn } from "@/ui/cn";
import { formatCalendarDate, formatDate, formatMoney, formatPhone } from "@/ui/format";
import { hasMessage, t } from "@/ui/messages";
import type { PortalQuote } from "./load";
import { acceptPath, declinePath, KEY_FIELD, quotePath, REASON_FIELD, SIGNED_NAME_FIELD, type AnswerForm } from "./paths";

/** The company as the page of a quote needs it. */
export interface QuoteCompany {
  displayName: string;
  phone: string | null;
  locale: string;
  timeZone: string;
}

/** The statuses in which the customer can still answer. */
const OPEN_STATUSES = new Set(["SENT"]);

const CONTROL = "w-full rounded-control border border-border-input bg-surface px-3 text-base text-text";
const SUBMIT = "inline-flex min-h-control-touch items-center justify-center rounded-control px-4 font-medium";

/**
 * The page of a quote for its customer (PILOT-F4.5), without a session: the lines and totals, the document, and the two
 * answers as plain HTML forms, so reading and accepting work without JavaScript. After an answer it says what follows.
 * A refused answer shows its reason at its form. `answerKey` makes the same form sent twice one answer.
 */
export function QuoteView({
  company,
  quote,
  token,
  refused,
  answerKey,
  limits,
}: {
  company: QuoteCompany;
  quote: PortalQuote;
  token: string;
  /** The form and the key of portal.refused of an answer that the server refused, from the address. */
  refused: { form: AnswerForm; reason: string } | null;
  answerKey: string;
  /** The longest typed name and reason that the server takes (src/modules/quotes/portal.ts). */
  limits: { name: number; reason: number };
}) {
  const money = (value: { amount: string; currency: string }) => formatMoney(value.amount, value.currency, company.locale);
  const name = company.displayName;
  const refusal = (form: AnswerForm) => {
    if (refused?.form !== form) return null;
    const key = `portal.refused.${refused.reason}`;
    return (
      <Callout tone="danger" live>
        {t(hasMessage(key) ? key : "portal.refused.other")}
      </Callout>
    );
  };

  return (
    <article className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold">{t("portal.quote.title")}</h1>
        <p className="text-text-muted">{t("portal.quote.number", { number: quote.number })}</p>
        {OPEN_STATUSES.has(quote.status) && <p>{t("portal.quote.validUntil", { date: formatCalendarDate(quote.validUntil, company.locale) })}</p>}
      </header>

      <Ending company={company} quote={quote} />

      {quote.message && (
        <section aria-labelledby="quote-message" className="rounded-card border border-border bg-surface p-4">
          <h2 id="quote-message" className="mb-1 font-semibold">
            {t("portal.quote.message", { company: name })}
          </h2>
          <p className="whitespace-pre-line">{quote.message}</p>
        </section>
      )}

      <section className="rounded-card border border-border bg-surface p-4">
        {/* Fixed columns that wrap long descriptions, so the table fits a phone of 320 px. */}
        <table className="w-full table-fixed text-left text-base [overflow-wrap:anywhere]">
          <caption className="sr-only">{t("portal.quote.linesCaption", { number: quote.number })}</caption>
          <colgroup>
            <col />
            <col className="w-12" />
            <col className="w-24" />
          </colgroup>
          <thead className="text-sm text-text-muted">
            <tr>
              <th scope="col" className="pb-2 pr-2 font-medium">
                {t("portal.quote.line")}
              </th>
              <th scope="col" className="pb-2 pr-2 text-right font-medium">
                <abbr title={t("portal.quote.quantity")} className="no-underline">
                  {t("portal.quote.quantityShort")}
                </abbr>
              </th>
              <th scope="col" className="pb-2 text-right font-medium">
                {t("portal.quote.lineTotal")}
              </th>
            </tr>
          </thead>
          <tbody>
            {quote.lines.map((line, index) => (
              <tr key={index} className="border-t border-border align-top">
                <td className="py-2 pr-2">
                  {line.description}
                  <span className="block text-sm text-text-muted">{t("portal.quote.each", { price: money(line.unitPrice) })}</span>
                </td>
                <td className="py-2 pr-2 text-right">{line.quantity}</td>
                <td className="py-2 text-right">{money(line.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-border pt-3">
          <dt>{t("portal.quote.subtotal")}</dt>
          <dd className="text-right">{money(quote.subtotal)}</dd>
          <dt>{t("portal.quote.tax")}</dt>
          <dd className="text-right">{money(quote.tax)}</dd>
          <dt className="text-lg font-semibold">{t("portal.quote.total")}</dt>
          <dd className="text-right text-lg font-semibold">{money(quote.total)}</dd>
        </dl>
      </section>

      {quote.pdfUrl && (
        <p>
          <a href={quote.pdfUrl} download className="inline-flex min-h-control-touch items-center font-medium text-text underline">
            {t("portal.quote.download")}
          </a>
        </p>
      )}

      {OPEN_STATUSES.has(quote.status) && (
        <>
          <AnswerForm id="accept" title={t("portal.quote.acceptTitle")} action={acceptPath(token)} answerKey={answerKey}>
            {refusal("accept")}
            <label htmlFor="signed-name" className="font-medium">
              {t("portal.quote.signedName")}
            </label>
            <input
              id="signed-name"
              name={SIGNED_NAME_FIELD}
              required
              maxLength={limits.name}
              autoComplete="name"
              aria-describedby="sign-meaning"
              className={cn(CONTROL, "min-h-control-touch")}
            />
            {/* The sentence stands right above the button, so the customer reads what the name means before signing. */}
            <p id="sign-meaning">{t("portal.quote.signMeaning", { total: money(quote.total) })}</p>
            <button type="submit" className={cn(SUBMIT, "bg-brand text-on-brand")}>
              {t("portal.quote.accept")}
            </button>
          </AnswerForm>
          <AnswerForm id="decline" title={t("portal.quote.declineTitle")} action={declinePath(token)} answerKey={answerKey}>
            {refusal("decline")}
            <label htmlFor="decline-reason" className="font-medium">
              {t("portal.quote.declineReason")}
            </label>
            <textarea id="decline-reason" name={REASON_FIELD} rows={3} maxLength={limits.reason} aria-describedby="decline-hint" className={cn(CONTROL, "py-2")} />
            <p id="decline-hint" className="text-text-muted">
              {t("portal.quote.declineHint", { company: name })}
            </p>
            <button type="submit" className={cn(SUBMIT, "border border-border-input bg-surface text-text")}>
              {t("portal.quote.decline")}
            </button>
          </AnswerForm>
        </>
      )}
    </article>
  );
}

/** One answer: a plain form that posts to its route, with the key that makes a second send one answer. */
function AnswerForm({ id, title, action, answerKey, children }: { id: AnswerForm; title: string; action: string; answerKey: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} id={id} className="rounded-card border border-border bg-surface p-4">
      <h2 id={`${id}-title`} className="mb-3 text-lg font-semibold">
        {title}
      </h2>
      <form method="post" action={action} className="flex flex-col gap-3">
        <input type="hidden" name={KEY_FIELD} value={answerKey} />
        {children}
      </form>
    </section>
  );
}

/** What the customer reads when the quote has an answer or has ended: what happens next, or whom to call. */
function Ending({ company, quote }: { company: QuoteCompany; quote: PortalQuote }) {
  const name = company.displayName;
  // A quote that ended without an order leaves the customer one way on: the phone of the company (PILOT-F4).
  const call = company.phone ? (
    <a href={`tel:${company.phone}`} className="font-medium underline">
      {t("portal.call", { phone: formatPhone(company.phone) })}
    </a>
  ) : undefined;
  switch (quote.status) {
    case "ACCEPTED":
      return (
        <Callout tone="success" title={t("portal.quote.accepted", { date: formatDate(quote.acceptedAt ?? quote.validUntil, company.timeZone, company.locale), name: quote.acceptedName ?? "" })}>
          {t("portal.quote.nextSteps", { company: name })}
        </Callout>
      );
    case "DECLINED":
      return (
        <Callout tone="info" action={call}>
          {t("portal.quote.declined", { company: name })}
        </Callout>
      );
    case "EXPIRED":
      return (
        <Callout tone="warning" action={call}>
          {t("portal.quote.expired", { date: formatCalendarDate(quote.validUntil, company.locale), company: name })}
        </Callout>
      );
    case "WITHDRAWN":
      return (
        <Callout tone="warning" action={call}>
          {t("portal.quote.withdrawn", { company: name })}
        </Callout>
      );
    case "SUPERSEDED":
      return quote.replacedByToken ? (
        <Callout
          tone="info"
          action={
            <a href={quotePath(quote.replacedByToken)} className="font-medium underline">
              {t("portal.quote.openNewest")}
            </a>
          }
        >
          {t("portal.quote.replaced", { company: name })}
        </Callout>
      ) : (
        <Callout tone="info">{t("portal.quote.replacedPending", { company: name })}</Callout>
      );
    default:
      return null;
  }
}
