import type { Metadata } from "next";
import { PortalQuotesDocument } from "@/generated/graphql/portal";
import { runPortalOperation } from "@/platform/pages/portal";
import { formatCalendarDate } from "@/ui/format";
import { t } from "@/ui/messages";
import { customerMetadata } from "../_customer/metadata";
import { moneyIn } from "../_customer/money";
import { PageTitle, RecordList, RecordRow } from "../_customer/rows";
import { CustomerPage } from "../_customer/shell";
import { QUOTES_PATH, quoteDetailPath } from "../paths";

// The quotes of the signed-in customer, newest first (PILOT-F6). "Show more" is a plain link with the cursor.

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const AFTER_PARAM = "after";
/** Quotes on one page of the list. */
const PAGE_SIZE = 20;

export const metadata: Metadata = customerMetadata(t("portal.quotes.pageTitle"));

/** Cost: one portal operation that reads 20 quotes. */
export default async function QuotesPage({ searchParams }: Props) {
  const after = (await searchParams)[AFTER_PARAM];
  const { company, quotes } = await runPortalOperation(PortalQuotesDocument, { first: PAGE_SIZE, after: typeof after === "string" ? after : null });
  const money = moneyIn(company.locale);
  return (
    <CustomerPage company={company} current="quotes">
      <PageTitle>{t("portal.quotes.title")}</PageTitle>
      {quotes.nodes.length === 0 ? (
        <p className="text-text-muted">{t("portal.quotes.empty")}</p>
      ) : (
        <RecordList>
          {quotes.nodes.map((quote) => (
            <RecordRow
              key={quote.id}
              href={quoteDetailPath(quote.id)}
              title={t("portal.quotes.row", { number: quote.number })}
              meta={t("portal.quotes.rowMeta", { status: t(`portal.quotes.status.${quote.status}`), total: money(quote.total) })}
              extra={quote.status === "SENT" ? t("portal.quotes.validUntil", { date: formatCalendarDate(quote.validUntil, company.locale) }) : undefined}
            />
          ))}
        </RecordList>
      )}
      {quotes.pageInfo.hasNextPage && quotes.pageInfo.endCursor && (
        <a href={`${QUOTES_PATH}?${new URLSearchParams({ [AFTER_PARAM]: quotes.pageInfo.endCursor })}`} className="self-start font-medium text-text underline">
          {t("portal.orders.more")}
        </a>
      )}
    </CustomerPage>
  );
}
