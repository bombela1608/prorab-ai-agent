import type { Metadata } from "next";
import { PortalHomeDocument, PortalSignInCompanyDocument } from "@/generated/graphql/portal";
import { portalSignedIn, runPortalOperation } from "@/platform/pages/portal";
import { formatCalendarDate, formatDate } from "@/ui/format";
import { t } from "@/ui/messages";
import { PortalShell } from "@/ui/portal-shell";
import { customerMetadata } from "./_customer/metadata";
import { moneyIn } from "./_customer/money";
import { PageTitle, RecordList, RecordRow } from "./_customer/rows";
import { CustomerPage } from "./_customer/shell";
import { nextVisit, servicesOf, visitTime } from "./_customer/visits";
import { invoicePath, ORDERS_PATH, orderPath, PORTAL_SIGN_IN_PATH, quoteDetailPath } from "./paths";

// The first page of the portal on the host of a company (PILOT-F6). Signed out it shows the company and "Sign in"; booking
// comes with PILOT-B6. Signed in it shows the next visit, then the quotes and invoices that need an answer, then the
// latest orders.

/** Orders on the first page. */
const RECENT_ORDERS = 3;

export async function generateMetadata(): Promise<Metadata> {
  const { company } = await runPortalOperation(PortalSignInCompanyDocument, {});
  return customerMetadata(t("portal.home.pageTitle", { company: company.displayName }));
}

/** Cost: signed out one portal operation; signed in one portal operation with four reads. */
export default async function PortalHomePage() {
  if (!(await portalSignedIn())) {
    const { company } = await runPortalOperation(PortalSignInCompanyDocument, {});
    return (
      <PortalShell company={company}>
        <section className="flex flex-col items-start gap-3">
          <h1 className="font-heading text-2xl font-semibold">{t("portal.home.welcome", { company: company.displayName })}</h1>
          <p>{t("portal.home.welcomeText")}</p>
          <a href={PORTAL_SIGN_IN_PATH} className="inline-flex min-h-control-touch items-center rounded-control bg-brand px-4 font-medium text-on-brand">
            {t("portal.home.signIn")}
          </a>
        </section>
      </PortalShell>
    );
  }

  const { company, profile, orders, quotes, invoices } = await runPortalOperation(PortalHomeDocument, {});
  const now = new Date().getTime();
  const money = moneyIn(company.locale);
  const next = nextVisit(orders.nodes, now);
  const openQuotes = quotes.nodes.filter((quote) => quote.status === "SENT");
  const recent = orders.nodes.slice(0, RECENT_ORDERS);

  return (
    <CustomerPage company={company} current="home">
      <PageTitle>{t("portal.home.hello", { name: profile.displayName })}</PageTitle>

      <section aria-labelledby="next-visit" className="flex flex-col gap-2 rounded-card border border-border bg-surface p-4">
        <h2 id="next-visit" className="text-lg font-semibold">
          {t("portal.home.nextVisit")}
        </h2>
        {next ? (
          <>
            <p className="font-medium">{next.visit.serviceNames.join(", ")}</p>
            <p>{visitTime(next.visit, company)}</p>
            {next.visit.specialistName && <p className="text-text-muted">{t("portal.visit.with", { name: next.visit.specialistName })}</p>}
            <a href={orderPath(next.order.id)} className="font-medium text-text underline">
              {t("portal.visit.order", { number: next.order.number })}
            </a>
          </>
        ) : (
          <p className="text-text-muted">{t("portal.home.noVisit")}</p>
        )}
      </section>

      <section aria-labelledby="attention" className="flex flex-col gap-2">
        <h2 id="attention" className="text-lg font-semibold">
          {t("portal.home.attention")}
        </h2>
        {openQuotes.length + invoices.nodes.length === 0 ? (
          <p className="text-text-muted">{t("portal.home.nothing")}</p>
        ) : (
          <RecordList>
            {invoices.nodes.map((invoice) => (
              <RecordRow
                key={invoice.id}
                href={invoicePath(invoice.id)}
                title={t("portal.home.invoiceRow", { number: invoice.number })}
                meta={
                  !invoice.dueAt
                    ? t("portal.home.dueNoDate", { balance: money(invoice.balance) })
                    : t(invoice.isOverdue ? "portal.home.overdue" : "portal.home.due", { balance: money(invoice.balance), date: formatDate(invoice.dueAt, company.timeZone, company.locale) })
                }
              />
            ))}
            {openQuotes.map((quote) => (
              <RecordRow
                key={quote.id}
                href={quoteDetailPath(quote.id)}
                title={t("portal.home.quoteRow", { number: quote.number })}
                meta={t("portal.home.answerBy", { date: formatCalendarDate(quote.validUntil, company.locale), total: money(quote.total) })}
              />
            ))}
          </RecordList>
        )}
      </section>

      <section aria-labelledby="recent" className="flex flex-col gap-2">
        <h2 id="recent" className="text-lg font-semibold">
          {t("portal.home.recent")}
        </h2>
        {recent.length === 0 ? (
          <p className="text-text-muted">{t("portal.home.noOrders")}</p>
        ) : (
          <>
            <RecordList>
              {recent.map((order) => (
                <RecordRow
                  key={order.id}
                  href={orderPath(order.id)}
                  title={t("portal.orders.row", { services: servicesOf(order.appointments), number: order.number })}
                  meta={t("portal.orders.rowMeta", { status: t(`portal.orders.status.${order.status}`), date: formatDate(order.appointments[0]?.startsAt ?? order.createdAt, company.timeZone, company.locale) })}
                />
              ))}
            </RecordList>
            <a href={ORDERS_PATH} className="self-start font-medium text-text underline">
              {t("portal.home.allOrders")}
            </a>
          </>
        )}
      </section>
    </CustomerPage>
  );
}

