import type { Metadata } from "next";
import { t } from "@/ui/messages";
import { findInvoice } from "../../_customer/find";
import { dueText } from "../../_customer/invoices";
import { LinesCard } from "../../_customer/lines";
import { customerMetadata } from "../../_customer/metadata";
import { moneyIn } from "../../_customer/money";
import { PageTitle } from "../../_customer/rows";
import { CustomerPage } from "../../_customer/shell";
import { INVOICES_PATH } from "../../paths";

// One invoice of the signed-in customer (PILOT-F6). Paying online comes with PILOT-B5 (`canPay` is false until then);
// the page says how to pay meanwhile.

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { invoice } = await findInvoice((await params).id);
  return customerMetadata(invoice ? t("portal.invoices.row", { number: invoice.number }) : t("portal.invoices.notFound"));
}

/** Cost: see findInvoice, shared with the title. */
export default async function InvoiceDetailPage({ params }: Props) {
  const { company, invoice } = await findInvoice((await params).id);
  if (!invoice) {
    return (
      <CustomerPage company={company} current="invoices">
        <PageTitle>{t("portal.invoices.notFound")}</PageTitle>
        <a href={INVOICES_PATH} className="self-start font-medium text-text underline">
          {t("portal.nav.invoices")}
        </a>
      </CustomerPage>
    );
  }
  const money = moneyIn(company.locale);
  const due = dueText(invoice, company);
  const unpaid = Number(invoice.balance.amount) > 0 && (invoice.status === "OPEN" || invoice.status === "PARTIALLY_PAID");
  return (
    <CustomerPage company={company} current="invoices">
      <header className="flex flex-col gap-1">
        <PageTitle>{t("portal.invoices.row", { number: invoice.number })}</PageTitle>
        <p className="text-text-muted">{t(`portal.invoices.status.${invoice.status}`)}</p>
        {due && <p className={invoice.isOverdue ? "font-medium text-danger" : undefined}>{due}</p>}
      </header>
      <LinesCard
        caption={t("portal.invoices.linesCaption", { number: invoice.number })}
        lines={invoice.lines}
        money={money}
        sums={[
          { label: t("portal.invoices.total"), value: money(invoice.total), strong: true },
          { label: t("portal.invoices.balance"), value: money(invoice.balance) },
        ]}
      />
      {invoice.pdfUrl && (
        <a href={invoice.pdfUrl} download className="inline-flex min-h-control-touch items-center self-start font-medium text-text underline">
          {t("portal.quote.download")}
        </a>
      )}
      {unpaid && <p className="text-text-muted">{t(company.phone ? "portal.invoices.pay" : "portal.invoices.payNoPhone", { company: company.displayName })}</p>}
    </CustomerPage>
  );
}
