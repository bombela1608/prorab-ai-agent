import type { Metadata } from "next";
import { PortalInvoicesDocument } from "@/generated/graphql/portal";
import { runPortalOperation } from "@/platform/pages/portal";
import { t } from "@/ui/messages";
import { customerMetadata } from "../_customer/metadata";
import { dueText } from "../_customer/invoices";
import { moneyIn } from "../_customer/money";
import { PageTitle, RecordList, RecordRow } from "../_customer/rows";
import { CustomerPage } from "../_customer/shell";
import { INVOICES_PATH, invoicePath } from "../paths";

// The invoices of the signed-in customer, newest first (PILOT-F6). "Show more" is a plain link with the cursor.

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const AFTER_PARAM = "after";
/** Invoices on one page of the list. */
const PAGE_SIZE = 20;

export const metadata: Metadata = customerMetadata(t("portal.invoices.pageTitle"));

/** Cost: one portal operation that reads 20 invoices. */
export default async function InvoicesPage({ searchParams }: Props) {
  const after = (await searchParams)[AFTER_PARAM];
  const { company, invoices } = await runPortalOperation(PortalInvoicesDocument, { first: PAGE_SIZE, after: typeof after === "string" ? after : null });
  const money = moneyIn(company.locale);
  return (
    <CustomerPage company={company} current="invoices">
      <PageTitle>{t("portal.invoices.title")}</PageTitle>
      {invoices.nodes.length === 0 ? (
        <p className="text-text-muted">{t("portal.invoices.empty")}</p>
      ) : (
        <RecordList>
          {invoices.nodes.map((invoice) => (
            <RecordRow
              key={invoice.id}
              href={invoicePath(invoice.id)}
              title={t("portal.invoices.row", { number: invoice.number })}
              meta={t("portal.invoices.rowMeta", { status: t(`portal.invoices.status.${invoice.status}`), total: money(invoice.total) })}
              extra={dueText(invoice, company)}
            />
          ))}
        </RecordList>
      )}
      {invoices.pageInfo.hasNextPage && invoices.pageInfo.endCursor && (
        <a href={`${INVOICES_PATH}?${new URLSearchParams({ [AFTER_PARAM]: invoices.pageInfo.endCursor })}`} className="self-start font-medium text-text underline">
          {t("portal.orders.more")}
        </a>
      )}
    </CustomerPage>
  );
}
