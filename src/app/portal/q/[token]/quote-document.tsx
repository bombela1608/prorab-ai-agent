import type { PortalQuotePageQuery } from "@/generated/graphql/portal";
import { Callout } from "@/ui/callout";
import { cn } from "@/ui/cn";
import { formatCalendarDate, formatDate, formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { companyColors } from "@/ui/portal-shell";
import { ANSWERS, quoteAnswerPath } from "./paths";

type Company = PortalQuotePageQuery["company"];
type Quote = NonNullable<PortalQuotePageQuery["quoteByToken"]>;
type Money = { amount: string; currency: string };

/** The place in the text of `portal.callUs` where the phone goes, as a link that calls it. */
const PHONE_PLACE = "{phone}";

/** The statuses with a text of their own below the quote; every other one is no longer open. */
const ANSWERABLE_OR_ANSWERED = ["SENT", "ACCEPTED", "DECLINED"];

const CONTROL = "w-full rounded-control border border-border-input bg-surface px-3 text-base text-text";
const BUTTON = "inline-flex min-h-control-touch items-center justify-center rounded-pill px-5 text-base font-semibold";

/** "Questions? Call … at <phone>", with the phone as a link, or nothing when the company gave no phone. */
export function CallCompany({ company }: { company: Company }) {
  if (!company.phone) return null;
  const [before, after] = t("portal.callUs", { company: company.displayName }).split(PHONE_PLACE);
  return (
    <p>
      {before}
      <a href={`tel:${company.phone}`} className="font-semibold text-brand underline">
        {company.phone}
      </a>
      {after}
    </p>
  );
}

export interface QuoteDocumentProps {
  company: Company;
  quote: Quote;
  token: string;
  /** The text of the reason the last answer was refused. */
  error: string | null;
  /** The idempotency keys of the two forms, new on each page load, so a form sent twice answers once. */
  keys: { accept: string; decline: string };
}

/**
 * The quote as the customer reads it: the work and the total, the last day, and the answers. A sent quote has the form
 * to accept with the typed name, the text above the button saying what the name means, and the form to decline with
 * an optional reason, opened by "Decline" without JavaScript (<details>). An accepted quote says what happens next.
 */
export function QuoteDocument({ company, quote, token, error, keys }: QuoteDocumentProps) {
  const locale = company.locale;
  const money = (value: Money) => formatMoney(value.amount, value.currency, locale);
  const brand = companyColors(company.primaryColor);
  return (
    <article className="flex flex-col gap-5" aria-labelledby="quote-title">
      <header className="flex flex-col gap-1">
        <h1 id="quote-title" className="text-2xl font-bold tracking-heading">
          {t("portal.quote.title")}
        </h1>
        <p className="text-text-muted">{t("portal.quote.heading", { company: company.displayName, number: quote.number })}</p>
      </header>

      {error && (
        <Callout tone="danger" live>
          {error}
        </Callout>
      )}

      {quote.message && (
        <section aria-labelledby="quote-message" className="rounded-card border border-border bg-surface p-4">
          <h2 id="quote-message" className="mb-1 text-sm font-semibold text-text-muted">
            {t("portal.quote.messageLabel", { company: company.displayName })}
          </h2>
          <p className="whitespace-pre-line">{quote.message}</p>
        </section>
      )}

      <section aria-label={t("portal.quote.linesLabel")} className="flex flex-col gap-2">
        <ul className="flex flex-col gap-2">
          {quote.lines.map((line, index) => (
            <li key={index} className="rounded-card border border-border bg-surface p-4">
              <p className="font-semibold">{line.description}</p>
              <p className="text-sm text-text-muted">
                {Number(line.quantity) === 1 ? money(line.total) : `${Number(line.quantity).toLocaleString(locale)} × ${money(line.unitPrice)} = ${money(line.total)}`}
              </p>
            </li>
          ))}
        </ul>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-card border border-border bg-surface p-4">
          <dt className="text-text-muted">{t("portal.quote.subtotal")}</dt>
          <dd className="text-right">{money(quote.subtotal)}</dd>
          <dt className="text-text-muted">{t("portal.quote.tax")}</dt>
          <dd className="text-right">{money(quote.tax)}</dd>
          <dt className="text-lg font-semibold">{t("portal.quote.total")}</dt>
          <dd className="text-right text-lg font-semibold" data-testid="quote-total">
            {money(quote.total)}
          </dd>
        </dl>
        {quote.status === "SENT" && <p>{t("portal.quote.validUntil", { date: formatCalendarDate(quote.validUntil, locale) })}</p>}
      </section>

      {quote.status === "SENT" && (
        <>
          <form method="post" action={quoteAnswerPath(token)} aria-labelledby="accept-title" className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4">
            <h2 id="accept-title" className="text-lg font-semibold">
              {t("portal.quote.acceptTitle")}
            </h2>
            <input type="hidden" name="answer" value={ANSWERS.accept} />
            <input type="hidden" name="key" value={keys.accept} />
            <div className="flex flex-col gap-1">
              <label htmlFor="signed-name" className="font-semibold">
                {t("portal.quote.nameLabel")}
              </label>
              <input id="signed-name" name="signedName" required autoComplete="name" aria-describedby="name-meaning" className={cn(CONTROL, "min-h-control-touch")} />
            </div>
            <p id="name-meaning" className="text-sm text-text-muted">
              {t("portal.quote.nameMeaning", { company: company.displayName })}
            </p>
            <button type="submit" className={cn(BUTTON, "w-fit")} style={brand}>
              {t("portal.quote.accept")}
            </button>
          </form>
          <details className="rounded-card border border-border bg-surface p-4">
            <summary className="cursor-pointer font-semibold">{t("portal.quote.decline")}</summary>
            <form method="post" action={quoteAnswerPath(token)} aria-labelledby="decline-title" className="mt-3 flex flex-col gap-3">
              <h2 id="decline-title" className="text-lg font-semibold">
                {t("portal.quote.declineTitle")}
              </h2>
              <input type="hidden" name="answer" value={ANSWERS.decline} />
              <input type="hidden" name="key" value={keys.decline} />
              <div className="flex flex-col gap-1">
                <label htmlFor="decline-reason" className="font-semibold">
                  {t("portal.quote.reasonLabel")}
                  <span className="ml-1 text-sm font-normal text-text-muted">({t("common.optional")})</span>
                </label>
                <textarea id="decline-reason" name="reason" rows={3} aria-describedby="reason-hint" className={cn(CONTROL, "py-2")} />
                <p id="reason-hint" className="text-sm text-text-muted">
                  {t("portal.quote.reasonHint", { company: company.displayName })}
                </p>
              </div>
              <button type="submit" className={cn(BUTTON, "w-fit border border-border-input bg-surface text-text")}>
                {t("portal.quote.declineConfirm")}
              </button>
            </form>
          </details>
        </>
      )}

      {quote.status === "ACCEPTED" && (
        <section aria-labelledby="next-title" className="flex flex-col gap-3">
          <Callout tone="success" title={t("portal.quote.acceptedTitle")}>
            {quote.acceptedName && quote.acceptedAt && t("portal.quote.acceptedBy", { name: quote.acceptedName, date: formatDate(quote.acceptedAt, company.timeZone, locale) })}
          </Callout>
          <h2 id="next-title" className="text-lg font-semibold">
            {t("portal.quote.nextTitle")}
          </h2>
          <p>{t("portal.quote.next", { company: company.displayName })}</p>
          {quote.pdfUrl && (
            <a href={quote.pdfUrl} className={cn(BUTTON, "w-fit")} style={brand}>
              {t("portal.quote.download")}
            </a>
          )}
          <CallCompany company={company} />
        </section>
      )}

      {quote.status === "DECLINED" && (
        <Callout tone="info" title={t("portal.quote.declinedTitle")}>
          <p>{t("portal.quote.declined", { company: company.displayName })}</p>
          <CallCompany company={company} />
        </Callout>
      )}

      {!ANSWERABLE_OR_ANSWERED.includes(quote.status) && (
        <Callout tone="warning" title={t("portal.quote.closedTitle")}>
          <p>{t("portal.quote.closed", { company: company.displayName })}</p>
          <CallCompany company={company} />
        </Callout>
      )}
    </article>
  );
}
