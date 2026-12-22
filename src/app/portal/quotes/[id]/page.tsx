import type { Metadata } from "next";
import { formatCalendarDate, formatDate } from "@/ui/format";
import { t } from "@/ui/messages";
import { findQuote } from "../../_customer/find";
import { LinesCard } from "../../_customer/lines";
import { customerMetadata } from "../../_customer/metadata";
import { moneyIn } from "../../_customer/money";
import { PageTitle } from "../../_customer/rows";
import { CustomerPage } from "../../_customer/shell";
import { QUOTES_PATH } from "../../paths";

// One quote of the signed-in customer (PILOT-F6). Accepting and declining with a sign-in (`quoteAccept`, `quoteDecline`)
// are still open in PILOT-B7; until then the page points to the link of the email, which answers (PILOT-F4).

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { quote } = await findQuote((await params).id);
  return customerMetadata(quote ? t("portal.quotes.row", { number: quote.number }) : t("portal.quotes.notFound"));
}

/** Cost: see findQuote, shared with the title. */
export default async function QuoteDetailPage({ params }: Props) {
  const { company, quote } = await findQuote((await params).id);
  if (!quote) {
    return (
      <CustomerPage company={company} current="quotes">
        <PageTitle>{t("portal.quotes.notFound")}</PageTitle>
        <a href={QUOTES_PATH} className="self-start font-medium text-text underline">
          {t("portal.nav.quotes")}
        </a>
      </CustomerPage>
    );
  }
  const money = moneyIn(company.locale);
  return (
    <CustomerPage company={company} current="quotes">
      <header className="flex flex-col gap-1">
        <PageTitle>{t("portal.quotes.row", { number: quote.number })}</PageTitle>
        <p className="text-text-muted">{t(`portal.quotes.status.${quote.status}`)}</p>
        {quote.status === "SENT" && <p>{t("portal.quotes.validUntil", { date: formatCalendarDate(quote.validUntil, company.locale) })}</p>}
        {quote.acceptedName && quote.acceptedAt && (
          <p>{t("portal.quote.accepted", { date: formatDate(quote.acceptedAt, company.timeZone, company.locale), name: quote.acceptedName })}</p>
        )}
      </header>
      {quote.message && (
        <section aria-labelledby="quote-message" className="rounded-card border border-border bg-surface p-4">
          <h2 id="quote-message" className="mb-1 font-semibold">
            {t("portal.quote.message", { company: company.displayName })}
          </h2>
          <p className="whitespace-pre-line">{quote.message}</p>
        </section>
      )}
      <LinesCard
        caption={t("portal.quote.linesCaption", { number: quote.number })}
        lines={quote.lines}
        money={money}
        sums={[
          { label: t("portal.quote.subtotal"), value: money(quote.subtotal) },
          { label: t("portal.quote.tax"), value: money(quote.tax) },
          { label: t("portal.quote.total"), value: money(quote.total), strong: true },
        ]}
      />
      {quote.pdfUrl && (
        <a href={quote.pdfUrl} download className="inline-flex min-h-control-touch items-center self-start font-medium text-text underline">
          {t("portal.quote.download")}
        </a>
      )}
      {quote.status === "SENT" && <p className="text-text-muted">{t("portal.quotes.answer", { company: company.displayName })}</p>}
    </CustomerPage>
  );
}
